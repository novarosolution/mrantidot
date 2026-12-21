import '../types/express';
import { Router, type Request, type Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import { Types } from 'mongoose';
import { requireAuth, requireRole } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';
import { bookingRefOf, type ActivityNote } from '../middleware/activityLog';
import { Booking } from '../models/Booking';
import { EXPENSE_CATEGORIES, EXPENSE_MODES, Expense, type IExpense } from '../models/Expense';
import { INQUIRY_SOURCES, INQUIRY_STATUSES, Inquiry, type IInquiry } from '../models/Inquiry';
import { LeaveRequest } from '../models/LeaveRequest';
import { MATERIAL_UNITS, MaterialIssue, type IMaterialIssue } from '../models/MaterialIssue';
import { REMINDER_KINDS, Reminder, type IReminder } from '../models/Reminder';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import {
  addDays,
  businessDayRange,
  daysInclusive,
  optionalDateKey,
  optionalObjectId,
  pageMeta,
  parseDateRange,
  parsePaging,
  searchRegex,
} from '../utils/adminList';
import { getBusinessSettings } from '../utils/businessSettings';
import { localDateKey } from '../utils/dateKey';

/**
 * Business tools for the admin (mounted at /api/admin/business, admin only):
 *
 *   GET    /overview?from&to          customers, upcoming visits, inquiries, reminders, leave per technician,
 *                                     bills, money received (cash vs bank/UPI), expenses, material
 *   GET    /inquiries?status&q&page&limit       status: all|new|follow_up|converted|lost|due
 *   POST   /inquiries   PATCH /inquiries/:id   DELETE /inquiries/:id
 *   GET    /reminders?filter&q&page&limit       filter: open|overdue|today|upcoming|done|all
 *   POST   /reminders   PATCH /reminders/:id   DELETE /reminders/:id
 *   GET    /expenses?from&to&mode&category&q&page&limit   (+ totals for the range)
 *   POST   /expenses    PATCH /expenses/:id    DELETE /expenses/:id
 *   GET    /material?from&to&technicianId&q&page&limit    (+ per-technician totals)
 *   POST   /material    PATCH /material/:id    DELETE /material/:id
 */
export const businessRouter = Router();

const adminOnly = [requireAuth, requireRole('admin')];

const AMOUNT_MAX = 10_000_000;
const QTY_MAX = 100_000;
const RANGE_MAX_DAYS = 400;
const UPCOMING_DAYS = 7;
const UPCOMING_LIST = 12;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SOURCE_LABELS: Record<string, string> = {
  call: 'Phone call',
  whatsapp: 'WhatsApp',
  walk_in: 'Walk-in',
  website: 'Website',
  reference: 'Reference',
  other: 'Other',
};
const MODE_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank' };
const PART_MODE_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', cheque: 'Cheque' };

function runValidation(req: Request, res: Response, next: () => void): void {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: errors.array()[0]?.msg ?? 'Validation failed' });
    return;
  }
  next();
}

function noteActivity(res: Response, activity: ActivityNote): void {
  res.locals.activity = activity;
}

function rupee(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function dayLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return `${d} ${MONTHS[m - 1] ?? ''} ${y}`;
}

function iso(value: Date | string | undefined): string | undefined {
  if (!value) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Trimmed single-line text, or undefined when empty. */
function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().replace(/\s+/g, ' ').slice(0, max);
  return t || undefined;
}

/** Multi-line note (keeps line breaks), or undefined when empty. */
function noteText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().slice(0, max);
  return t || undefined;
}

/** A 10–13 digit phone as typed; undefined when empty. */
function phoneOf(v: unknown): string | undefined {
  const t = text(v, 20);
  if (!t) return undefined;
  const digits = t.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 13) throw new AppError(400, 'Enter a valid mobile number');
  return t;
}

async function adminName(id: string): Promise<string> {
  const user = await User.findById(id).select('name').lean<{ name?: string }>();
  return user?.name || 'Admin';
}

function creator(doc: { createdBy: Types.ObjectId; createdByName?: string }) {
  return { id: String(doc.createdBy), name: doc.createdByName || 'Admin' };
}

/** `from` + `to` both or neither (at most RANGE_MAX_DAYS). */
function rangeOf(query: Record<string, unknown>): { from: string; to: string } | null {
  const r = parseDateRange(query, { maxDays: RANGE_MAX_DAYS });
  if ((r.from && !r.to) || (!r.from && r.to)) throw new AppError(400, 'Send both from and to');
  return r.from && r.to ? { from: r.from, to: r.to } : null;
}

function notFutureDay(key: string, label: string): string {
  if (key > localDateKey()) throw new AppError(400, `${label} can’t be in the future.`);
  return key;
}

/** Validators that become optional for PATCH. */
type Chain = ReturnType<typeof body>;
const req = (partial: boolean, chain: Chain): Chain => (partial ? chain.optional() : chain);

/* =========================================================================================
 * Inquiries
 * ======================================================================================= */

function inquiryJson(i: IInquiry, today: string) {
  const open = i.status === 'new' || i.status === 'follow_up';
  return {
    id: String(i._id),
    name: i.name,
    phone: i.phone,
    service: i.service || undefined,
    city: i.city || undefined,
    source: i.source,
    sourceLabel: SOURCE_LABELS[i.source] ?? i.source,
    status: i.status,
    followUpDate: i.followUpDate || undefined,
    followUpDue: Boolean(open && i.followUpDate && i.followUpDate <= today),
    note: i.note || undefined,
    createdBy: creator(i),
    createdAt: iso(i.createdAt),
    updatedAt: iso(i.updatedAt),
  };
}

businessRouter.get(
  '/inquiries',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const today = localDateKey();
    const status = typeof query.status === 'string' && query.status ? query.status : 'all';
    const dueCond = { status: { $in: ['new', 'follow_up'] }, followUpDate: { $lte: today } };
    const base: Record<string, unknown> = {};
    const rx = searchRegex(query.q);
    if (rx) base.$or = [{ name: rx }, { phone: rx }, { service: rx }, { city: rx }, { note: rx }];
    const filter: Record<string, unknown> = { ...base };
    if (status === 'due') Object.assign(filter, dueCond);
    else if (status !== 'all') {
      if (!(INQUIRY_STATUSES as readonly string[]).includes(status)) throw new AppError(400, 'Unknown status');
      filter.status = status;
    }
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const sort: Record<string, 1 | -1> = status === 'due' ? { followUpDate: 1, createdAt: -1 } : { createdAt: -1 };
    const [items, total, statusRows, due] = await Promise.all([
      Inquiry.find(filter).sort(sort).skip(paging.skip).limit(paging.limit),
      Inquiry.countDocuments(filter),
      Inquiry.aggregate<{ _id: string; count: number }>([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Inquiry.countDocuments({ ...base, ...dueCond }),
    ]);
    const counts: Record<string, number> = { all: 0, new: 0, follow_up: 0, converted: 0, lost: 0, due };
    for (const r of statusRows) {
      counts[r._id] = r.count;
      counts.all += r.count;
    }
    res.json({ inquiries: items.map((i) => inquiryJson(i, today)), counts, ...pageMeta(total, paging) });
  }),
);

const inquiryRules = (partial: boolean) => [
  req(partial, body('name')).isString().trim().isLength({ min: 2, max: 80 }).withMessage('Enter the name (2–80 characters)'),
  req(partial, body('phone')).isString().trim().isLength({ min: 10, max: 20 }).withMessage('Enter a valid mobile number'),
  body('service').optional({ values: 'null' }).isString().isLength({ max: 80 }),
  body('city').optional({ values: 'null' }).isString().isLength({ max: 60 }),
  body('source').optional().isIn([...INQUIRY_SOURCES]).withMessage('Pick where the inquiry came from'),
  body('status').optional().isIn([...INQUIRY_STATUSES]).withMessage('Pick a status'),
  body('followUpDate')
    .optional({ values: 'null' })
    .custom((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(String(v)))
    .withMessage('Pick the follow-up date'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }).withMessage('Keep the note under 500 characters'),
];

function applyInquiry(target: Partial<IInquiry>, b: Record<string, unknown>, unset: Record<string, 1>): void {
  if (b.name !== undefined) target.name = text(b.name, 80);
  if (b.phone !== undefined) target.phone = phoneOf(b.phone);
  for (const [k, max] of [
    ['service', 80],
    ['city', 60],
  ] as const) {
    if (b[k] === undefined) continue;
    const v = text(b[k], max);
    if (v) target[k] = v;
    else unset[k] = 1;
  }
  if (b.source !== undefined) target.source = b.source as IInquiry['source'];
  if (b.status !== undefined) target.status = b.status as IInquiry['status'];
  if (b.followUpDate !== undefined) {
    const v = b.followUpDate ? optionalDateKey(b.followUpDate, 'followUpDate') : undefined;
    if (v) target.followUpDate = v;
    else unset.followUpDate = 1;
  }
  if (b.note !== undefined) {
    const v = noteText(b.note, 500);
    if (v) target.note = v;
    else unset.note = 1;
  }
}

const STATUS_WORDS: Record<string, string> = { new: 'new', follow_up: 'follow up', converted: 'converted', lost: 'lost' };

businessRouter.post(
  '/inquiries',
  ...adminOnly,
  ...inquiryRules(false),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const doc: Partial<IInquiry> = {};
    applyInquiry(doc, request.body, {});
    if (!doc.name || !doc.phone) throw new AppError(400, 'Enter the name and mobile number');
    if (!doc.status) doc.status = doc.followUpDate ? 'follow_up' : 'new';
    const inquiry = await Inquiry.create({
      ...doc,
      source: doc.source ?? 'call',
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    noteActivity(res, {
      summary: `Added inquiry from ${inquiry.name}${inquiry.service ? ` — ${inquiry.service}` : ''}`,
      targetId: String(inquiry._id),
      targetType: 'inquiry',
      targetLabel: inquiry.name,
    });
    res.status(201).json({ inquiry: inquiryJson(inquiry, localDateKey()) });
  }),
);

businessRouter.patch(
  '/inquiries/:id',
  ...adminOnly,
  param('id').isMongoId(),
  ...inquiryRules(true),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const set: Partial<IInquiry> = {};
    const unset: Record<string, 1> = {};
    applyInquiry(set, request.body, unset);
    const inquiry = await Inquiry.findByIdAndUpdate(
      request.params.id,
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, runValidators: true },
    );
    if (!inquiry) throw new AppError(404, 'Inquiry not found — it may have been deleted.');
    noteActivity(res, {
      summary: set.status
        ? `Inquiry from ${inquiry.name} marked ${STATUS_WORDS[inquiry.status] ?? inquiry.status}`
        : `Edited inquiry from ${inquiry.name}`,
      targetType: 'inquiry',
      targetLabel: inquiry.name,
    });
    res.json({ inquiry: inquiryJson(inquiry, localDateKey()) });
  }),
);

businessRouter.delete(
  '/inquiries/:id',
  ...adminOnly,
  param('id').isMongoId(),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const inquiry = await Inquiry.findByIdAndDelete(request.params.id);
    if (!inquiry) throw new AppError(404, 'Inquiry not found — it may have been deleted already.');
    noteActivity(res, { summary: `Deleted inquiry from ${inquiry.name}`, targetType: 'inquiry', targetLabel: inquiry.name });
    res.json({ ok: true });
  }),
);

/* =========================================================================================
 * Reminders
 * ======================================================================================= */

function reminderState(r: IReminder, today: string): 'done' | 'overdue' | 'today' | 'upcoming' {
  if (r.done) return 'done';
  if (r.dueDate < today) return 'overdue';
  return r.dueDate === today ? 'today' : 'upcoming';
}

function reminderJson(r: IReminder, today: string) {
  return {
    id: String(r._id),
    kind: r.kind,
    title: r.title,
    note: r.note || undefined,
    dueDate: r.dueDate,
    dueTime: r.dueTime || undefined,
    customerName: r.customerName || undefined,
    customerPhone: r.customerPhone || undefined,
    serviceName: r.serviceName || undefined,
    done: r.done,
    doneAt: iso(r.doneAt),
    state: reminderState(r, today),
    createdBy: creator(r),
    createdAt: iso(r.createdAt),
  };
}

businessRouter.get(
  '/reminders',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const today = localDateKey();
    const filterKey = typeof query.filter === 'string' && query.filter ? query.filter : 'open';
    const base: Record<string, unknown> = {};
    const rx = searchRegex(query.q);
    if (rx) base.$or = [{ title: rx }, { note: rx }, { customerName: rx }, { customerPhone: rx }, { serviceName: rx }];
    if (typeof query.kind === 'string' && (REMINDER_KINDS as readonly string[]).includes(query.kind)) base.kind = query.kind;
    // Date range tab: reminders due on these days (any state unless a filter narrows it).
    const dueRange = rangeOf(query);
    if (dueRange) base.dueDate = { $gte: dueRange.from, $lte: dueRange.to };
    const conds: Record<string, Record<string, unknown>> = {
      open: { done: false },
      overdue: { done: false, dueDate: { $lt: today } },
      today: { done: false, dueDate: today },
      upcoming: { done: false, dueDate: { $gt: today } },
      done: { done: true },
      all: {},
    };
    const cond = conds[filterKey];
    if (!cond) throw new AppError(400, 'Unknown filter');
    const filter = { ...base, ...cond };
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const sort: Record<string, 1 | -1> =
      filterKey === 'done'
        ? { doneAt: -1, dueDate: -1 }
        : filterKey === 'all'
          ? { done: 1, dueDate: 1, dueTime: 1 }
          : { dueDate: 1, dueTime: 1, createdAt: 1 };
    const keys = Object.keys(conds);
    const [items, total, ...countList] = await Promise.all([
      Reminder.find(filter).sort(sort).skip(paging.skip).limit(paging.limit),
      Reminder.countDocuments(filter),
      ...keys.map((k) => Reminder.countDocuments({ ...base, ...conds[k] })),
    ]);
    const counts = Object.fromEntries(keys.map((k, i) => [k, countList[i] as unknown as number]));
    res.json({ reminders: (items as IReminder[]).map((r) => reminderJson(r, today)), counts, ...pageMeta(total as number, paging) });
  }),
);

const reminderRules = (partial: boolean) => [
  body('kind').optional().isIn([...REMINDER_KINDS]).withMessage('Pick task or service'),
  req(partial, body('title')).isString().trim().isLength({ min: 2, max: 120 }).withMessage('Write what to do (2–120 characters)'),
  req(partial, body('dueDate')).isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Pick the date'),
  body('dueTime')
    .optional({ values: 'null' })
    .custom((v) => v === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)))
    .withMessage('Pick a time like 10:30'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }).withMessage('Keep the note under 500 characters'),
  body('customerName').optional({ values: 'null' }).isString().isLength({ max: 80 }),
  body('customerPhone').optional({ values: 'null' }).isString().isLength({ max: 20 }),
  body('serviceName').optional({ values: 'null' }).isString().isLength({ max: 80 }),
  body('done').optional().isBoolean(),
];

function applyReminder(target: Partial<IReminder>, b: Record<string, unknown>, unset: Record<string, 1>): void {
  if (b.kind !== undefined) target.kind = b.kind as IReminder['kind'];
  if (b.title !== undefined) target.title = text(b.title, 120);
  if (b.dueDate !== undefined) target.dueDate = optionalDateKey(b.dueDate, 'dueDate');
  if (b.dueTime !== undefined) {
    if (b.dueTime) target.dueTime = String(b.dueTime);
    else unset.dueTime = 1;
  }
  if (b.note !== undefined) {
    const v = noteText(b.note, 500);
    if (v) target.note = v;
    else unset.note = 1;
  }
  for (const [k, max] of [
    ['customerName', 80],
    ['serviceName', 80],
  ] as const) {
    if (b[k] === undefined) continue;
    const v = text(b[k], max);
    if (v) target[k] = v;
    else unset[k] = 1;
  }
  if (b.customerPhone !== undefined) {
    const v = phoneOf(b.customerPhone);
    if (v) target.customerPhone = v;
    else unset.customerPhone = 1;
  }
  if (b.done !== undefined) {
    const done = b.done === true || b.done === 'true';
    target.done = done;
    if (done) target.doneAt = new Date();
    else unset.doneAt = 1;
  }
}

businessRouter.post(
  '/reminders',
  ...adminOnly,
  ...reminderRules(false),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const doc: Partial<IReminder> = {};
    applyReminder(doc, { ...request.body, done: undefined }, {});
    if (!doc.title || !doc.dueDate) throw new AppError(400, 'Write what to do and pick the date');
    const reminder = await Reminder.create({
      ...doc,
      kind: doc.kind ?? 'task',
      done: false,
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    noteActivity(res, {
      summary: `Added reminder “${reminder.title}” for ${dayLabel(reminder.dueDate)}`,
      targetId: String(reminder._id),
      targetType: 'reminder',
      targetLabel: reminder.title,
    });
    res.status(201).json({ reminder: reminderJson(reminder, localDateKey()) });
  }),
);

businessRouter.patch(
  '/reminders/:id',
  ...adminOnly,
  param('id').isMongoId(),
  ...reminderRules(true),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const set: Partial<IReminder> = {};
    const unset: Record<string, 1> = {};
    applyReminder(set, request.body, unset);
    const reminder = await Reminder.findByIdAndUpdate(
      request.params.id,
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, runValidators: true },
    );
    if (!reminder) throw new AppError(404, 'Reminder not found — it may have been deleted.');
    const onlyDone = Object.keys(request.body).every((k) => k === 'done');
    noteActivity(res, {
      summary: onlyDone
        ? `${reminder.done ? 'Done' : 'Reopened'}: reminder “${reminder.title}”`
        : `Edited reminder “${reminder.title}”`,
      targetType: 'reminder',
      targetLabel: reminder.title,
    });
    res.json({ reminder: reminderJson(reminder, localDateKey()) });
  }),
);

businessRouter.delete(
  '/reminders/:id',
  ...adminOnly,
  param('id').isMongoId(),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const reminder = await Reminder.findByIdAndDelete(request.params.id);
    if (!reminder) throw new AppError(404, 'Reminder not found — it may have been deleted already.');
    noteActivity(res, { summary: `Deleted reminder “${reminder.title}”`, targetType: 'reminder', targetLabel: reminder.title });
    res.json({ ok: true });
  }),
);

/* =========================================================================================
 * Expenses
 * ======================================================================================= */

function expenseJson(e: IExpense) {
  return {
    id: String(e._id),
    date: e.date,
    paidTo: e.paidTo,
    category: e.category,
    amount: e.amount,
    mode: e.mode,
    modeLabel: MODE_LABELS[e.mode] ?? e.mode,
    reference: e.reference || undefined,
    note: e.note || undefined,
    createdBy: creator(e),
    createdAt: iso(e.createdAt),
  };
}

businessRouter.get(
  '/expenses',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const range = rangeOf(query);
    const base: Record<string, unknown> = {};
    if (range) base.date = { $gte: range.from, $lte: range.to };
    if (typeof query.category === 'string' && query.category) {
      if (!(EXPENSE_CATEGORIES as readonly string[]).includes(query.category)) throw new AppError(400, 'Unknown category');
      base.category = query.category;
    }
    const rx = searchRegex(query.q);
    if (rx) base.$or = [{ paidTo: rx }, { note: rx }, { reference: rx }];
    const filter: Record<string, unknown> = { ...base };
    if (typeof query.mode === 'string' && query.mode && query.mode !== 'all') {
      if (!(EXPENSE_MODES as readonly string[]).includes(query.mode)) throw new AppError(400, 'Unknown payment mode');
      filter.mode = query.mode;
    }
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const [items, total, byMode, byCategory] = await Promise.all([
      Expense.find(filter).sort({ date: -1, createdAt: -1 }).skip(paging.skip).limit(paging.limit),
      Expense.countDocuments(filter),
      Expense.aggregate<{ _id: string; amount: number; count: number }>([
        { $match: base },
        { $group: { _id: '$mode', amount: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      Expense.aggregate<{ _id: string; amount: number; count: number }>([
        { $match: filter },
        { $group: { _id: '$category', amount: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $sort: { amount: -1 } },
      ]),
    ]);
    const mode = (k: string) => byMode.find((r) => r._id === k);
    const allCount = byMode.reduce((s, r) => s + r.count, 0);
    const totals = {
      count: allCount,
      total: byMode.reduce((s, r) => s + r.amount, 0),
      cash: mode('cash')?.amount ?? 0,
      upi: mode('upi')?.amount ?? 0,
      bank: mode('bank')?.amount ?? 0,
      counts: { all: allCount, cash: mode('cash')?.count ?? 0, upi: mode('upi')?.count ?? 0, bank: mode('bank')?.count ?? 0 },
      byCategory: byCategory.map((r) => ({ category: r._id, amount: r.amount, count: r.count })),
    };
    res.json({
      ...(range ? { from: range.from, to: range.to } : {}),
      expenses: items.map(expenseJson),
      totals,
      ...pageMeta(total, paging),
    });
  }),
);

const expenseRules = (partial: boolean) => [
  req(partial, body('date')).isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Pick the date'),
  req(partial, body('paidTo')).isString().trim().isLength({ min: 2, max: 80 }).withMessage('Write who was paid (2–80 characters)'),
  req(partial, body('amount')).isFloat({ min: 1, max: AMOUNT_MAX }).withMessage(`Enter an amount from ₹1 to ${rupee(AMOUNT_MAX)}`),
  body('category').optional().isIn([...EXPENSE_CATEGORIES]).withMessage('Pick a category'),
  body('mode').optional().isIn([...EXPENSE_MODES]).withMessage('Pick cash, UPI or bank'),
  body('reference').optional({ values: 'null' }).isString().isLength({ max: 80 }),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 300 }).withMessage('Keep the note under 300 characters'),
];

function applyExpense(target: Partial<IExpense>, b: Record<string, unknown>, unset: Record<string, 1>): void {
  if (b.date !== undefined) target.date = notFutureDay(optionalDateKey(b.date, 'date')!, 'The date');
  if (b.paidTo !== undefined) target.paidTo = text(b.paidTo, 80);
  if (b.amount !== undefined) target.amount = Math.round(Number(b.amount));
  if (b.category !== undefined) target.category = b.category as IExpense['category'];
  if (b.mode !== undefined) target.mode = b.mode as IExpense['mode'];
  if (b.reference !== undefined) {
    const v = text(b.reference, 80);
    if (v) target.reference = v;
    else unset.reference = 1;
  }
  if (b.note !== undefined) {
    const v = noteText(b.note, 300);
    if (v) target.note = v;
    else unset.note = 1;
  }
}

businessRouter.post(
  '/expenses',
  ...adminOnly,
  ...expenseRules(false),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const doc: Partial<IExpense> = {};
    applyExpense(doc, request.body, {});
    if (!doc.paidTo || !doc.amount || doc.amount < 1) throw new AppError(400, 'Write who was paid and the amount');
    const expense = await Expense.create({
      ...doc,
      category: doc.category ?? 'other',
      mode: doc.mode ?? 'cash',
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    noteActivity(res, {
      summary: `Added expense ${rupee(expense.amount)} to ${expense.paidTo} (${MODE_LABELS[expense.mode]}) on ${dayLabel(expense.date)}`,
      targetId: String(expense._id),
      targetType: 'expense',
      targetLabel: expense.paidTo,
    });
    res.status(201).json({ expense: expenseJson(expense) });
  }),
);

businessRouter.patch(
  '/expenses/:id',
  ...adminOnly,
  param('id').isMongoId(),
  ...expenseRules(true),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const set: Partial<IExpense> = {};
    const unset: Record<string, 1> = {};
    applyExpense(set, request.body, unset);
    const expense = await Expense.findByIdAndUpdate(
      request.params.id,
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, runValidators: true },
    );
    if (!expense) throw new AppError(404, 'Expense not found — it may have been deleted.');
    noteActivity(res, {
      summary: `Edited expense ${rupee(expense.amount)} to ${expense.paidTo}`,
      targetType: 'expense',
      targetLabel: expense.paidTo,
    });
    res.json({ expense: expenseJson(expense) });
  }),
);

businessRouter.delete(
  '/expenses/:id',
  ...adminOnly,
  param('id').isMongoId(),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const expense = await Expense.findByIdAndDelete(request.params.id);
    if (!expense) throw new AppError(404, 'Expense not found — it may have been deleted already.');
    noteActivity(res, {
      summary: `Deleted expense ${rupee(expense.amount)} to ${expense.paidTo} (${dayLabel(expense.date)})`,
      targetType: 'expense',
      targetLabel: expense.paidTo,
    });
    res.json({ ok: true });
  }),
);

/* =========================================================================================
 * Material given to technicians
 * ======================================================================================= */

function materialJson(m: IMaterialIssue, names: Map<string, string>) {
  return {
    id: String(m._id),
    date: m.date,
    technicianId: String(m.technicianId),
    technicianName: names.get(String(m.technicianId)) ?? 'Technician',
    item: m.item,
    quantity: m.quantity,
    unit: m.unit,
    note: m.note || undefined,
    createdBy: creator(m),
    createdAt: iso(m.createdAt),
  };
}

async function namesOf(ids: Types.ObjectId[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>();
  return new Map(users.map((u) => [String(u._id), u.name]));
}

async function technicianOr404(id: unknown): Promise<{ _id: Types.ObjectId; name: string }> {
  if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) throw new AppError(400, 'Pick a technician');
  const tech = await User.findOne({ _id: id, role: 'technician' })
    .select('name')
    .lean<{ _id: Types.ObjectId; name: string }>();
  if (!tech) throw new AppError(404, 'Technician not found');
  return tech;
}

/** "1.5" → 1.5; at most two decimals. */
function qty(v: unknown): number {
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n) || n <= 0 || n > QTY_MAX) throw new AppError(400, 'Enter how much was given');
  return n;
}

businessRouter.get(
  '/material',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const range = rangeOf(query);
    const filter: Record<string, unknown> = {};
    if (range) filter.date = { $gte: range.from, $lte: range.to };
    const rx = searchRegex(query.q);
    if (rx) filter.$or = [{ item: rx }, { note: rx }];
    const tech = optionalObjectId(query.technicianId, 'technicianId');
    if (tech) filter.technicianId = tech;
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const [items, total, perTech, itemNames] = await Promise.all([
      MaterialIssue.find(filter).sort({ date: -1, createdAt: -1 }).skip(paging.skip).limit(paging.limit),
      MaterialIssue.countDocuments(filter),
      MaterialIssue.aggregate<{ _id: { tech: Types.ObjectId; item: string; unit: string }; quantity: number; entries: number }>([
        { $match: filter },
        {
          $group: {
            _id: { tech: '$technicianId', item: '$item', unit: '$unit' },
            quantity: { $sum: '$quantity' },
            entries: { $sum: 1 },
          },
        },
      ]),
      MaterialIssue.distinct('item'),
    ]);
    const names = await namesOf([...items.map((m) => m.technicianId), ...perTech.map((r) => r._id.tech)]);
    type TechRow = { technicianId: string; name: string; entries: number; items: { item: string; unit: string; quantity: number }[] };
    const byTech = new Map<string, TechRow>();
    for (const r of perTech) {
      const id = String(r._id.tech);
      const row = byTech.get(id) ?? { technicianId: id, name: names.get(id) ?? 'Technician', entries: 0, items: [] };
      row.entries += r.entries;
      row.items.push({ item: r._id.item, unit: r._id.unit, quantity: Math.round(r.quantity * 100) / 100 });
      byTech.set(id, row);
    }
    const technicians = [...byTech.values()]
      .map((t) => ({ ...t, items: t.items.sort((a, b) => a.item.localeCompare(b.item)) }))
      .sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name));
    res.json({
      ...(range ? { from: range.from, to: range.to } : {}),
      issues: items.map((m) => materialJson(m, names)),
      summary: { entries: total, technicians },
      itemSuggestions: (itemNames as string[]).sort((a, b) => a.localeCompare(b)).slice(0, 50),
      units: MATERIAL_UNITS,
      ...pageMeta(total, paging),
    });
  }),
);

const materialRules = (partial: boolean) => [
  req(partial, body('date')).isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Pick the date'),
  req(partial, body('technicianId')).isMongoId().withMessage('Pick a technician'),
  req(partial, body('item')).isString().trim().isLength({ min: 2, max: 80 }).withMessage('Write the material name (2–80 characters)'),
  req(partial, body('quantity')).isFloat({ gt: 0, max: QTY_MAX }).withMessage('Enter how much was given'),
  body('unit').optional().isIn([...MATERIAL_UNITS]).withMessage('Pick a unit'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 300 }).withMessage('Keep the note under 300 characters'),
];

businessRouter.post(
  '/material',
  ...adminOnly,
  ...materialRules(false),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const tech = await technicianOr404(request.body.technicianId);
    const date = notFutureDay(optionalDateKey(request.body.date, 'date')!, 'The date');
    const issue = await MaterialIssue.create({
      date,
      technicianId: tech._id,
      item: text(request.body.item, 80),
      quantity: qty(request.body.quantity),
      unit: request.body.unit ?? 'pcs',
      note: noteText(request.body.note, 300),
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    noteActivity(res, {
      summary: `Gave ${issue.quantity} ${issue.unit} ${issue.item} to ${tech.name} on ${dayLabel(date)}`,
      targetId: String(tech._id),
      targetType: 'technician',
      targetLabel: tech.name,
      fields: ['material'],
    });
    res.status(201).json({ issue: materialJson(issue, new Map([[String(tech._id), tech.name]])) });
  }),
);

businessRouter.patch(
  '/material/:id',
  ...adminOnly,
  param('id').isMongoId(),
  ...materialRules(true),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const set: Partial<IMaterialIssue> = {};
    const unset: Record<string, 1> = {};
    const b = request.body as Record<string, unknown>;
    if (b.technicianId !== undefined) set.technicianId = (await technicianOr404(b.technicianId))._id;
    if (b.date !== undefined) set.date = notFutureDay(optionalDateKey(b.date, 'date')!, 'The date');
    if (b.item !== undefined) set.item = text(b.item, 80);
    if (b.quantity !== undefined) set.quantity = qty(b.quantity);
    if (b.unit !== undefined) set.unit = b.unit as IMaterialIssue['unit'];
    if (b.note !== undefined) {
      const v = noteText(b.note, 300);
      if (v) set.note = v;
      else unset.note = 1;
    }
    const issue = await MaterialIssue.findByIdAndUpdate(
      request.params.id,
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, runValidators: true },
    );
    if (!issue) throw new AppError(404, 'Entry not found — it may have been deleted.');
    const names = await namesOf([issue.technicianId]);
    const techName = names.get(String(issue.technicianId)) ?? 'a technician';
    noteActivity(res, {
      summary: `Edited material entry: ${issue.quantity} ${issue.unit} ${issue.item} for ${techName}`,
      targetId: String(issue.technicianId),
      targetType: 'technician',
      targetLabel: techName,
      fields: ['material'],
    });
    res.json({ issue: materialJson(issue, names) });
  }),
);

businessRouter.delete(
  '/material/:id',
  ...adminOnly,
  param('id').isMongoId(),
  (request: Request, res: Response, next: () => void) => runValidation(request, res, next),
  asyncHandler(async (request, res) => {
    const issue = await MaterialIssue.findByIdAndDelete(request.params.id);
    if (!issue) throw new AppError(404, 'Entry not found — it may have been deleted already.');
    const names = await namesOf([issue.technicianId]);
    const techName = names.get(String(issue.technicianId)) ?? 'a technician';
    noteActivity(res, {
      summary: `Deleted material entry: ${issue.quantity} ${issue.unit} ${issue.item} for ${techName} (${dayLabel(issue.date)})`,
      targetId: String(issue.technicianId),
      targetType: 'technician',
      targetLabel: techName,
      fields: ['material'],
    });
    res.json({ ok: true });
  }),
);

/* =========================================================================================
 * Overview
 * ======================================================================================= */

type NameRef = { _id: Types.ObjectId; name?: string; phone?: string } | null | undefined;
type UpcomingLean = {
  _id: Types.ObjectId;
  status: string;
  schedule?: { date?: string; slot?: string; time?: string };
  scheduleConfirmedAt?: Date;
  serviceId?: NameRef;
  customerId?: NameRef;
  technicianId?: NameRef;
  address?: string;
};

businessRouter.get(
  '/overview',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const today = localDateKey();
    const range = rangeOf(request.query as Record<string, unknown>) ?? { from: addDays(today, -29), to: today };
    const { start, end } = businessDayRange(range.from, range.to);
    const upcomingTo = addDays(today, UPCOMING_DAYS - 1);
    const settings = await getBusinessSettings();
    const methodLabel = (key: string) =>
      key === 'cash' ? 'Cash' : (settings.payments.methods.find((m) => m.key === key)?.label ?? key);

    const [
      customersTotal,
      customersNew,
      upcomingCount,
      upcomingRaw,
      inquiryRows,
      inquiriesDue,
      inquiriesInRange,
      remindersOverdue,
      remindersToday,
      remindersOpen,
      leaves,
      bills,
      paidRows,
      partRows,
      unpaidRows,
      expenseRows,
      materialRows,
    ] = await Promise.all([
      User.countDocuments({ role: 'customer' }),
      User.countDocuments({ role: 'customer', createdAt: { $gte: start, $lt: end } }),
      Booking.countDocuments({ status: { $in: ['pending', 'confirmed'] }, 'schedule.date': { $gte: today, $lte: upcomingTo } }),
      Booking.find({ status: { $in: ['pending', 'confirmed'] }, 'schedule.date': { $gte: today } })
        .sort({ 'schedule.date': 1, 'schedule.slot': 1, 'schedule.time': 1, createdAt: 1 })
        .limit(UPCOMING_LIST)
        .populate('serviceId', 'name')
        .populate('customerId', 'name phone')
        .populate('technicianId', 'name')
        .lean(),
      Inquiry.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Inquiry.countDocuments({ status: { $in: ['new', 'follow_up'] }, followUpDate: { $lte: today } }),
      Inquiry.countDocuments({ createdAt: { $gte: start, $lt: end } }),
      Reminder.countDocuments({ done: false, dueDate: { $lt: today } }),
      Reminder.countDocuments({ done: false, dueDate: today }),
      Reminder.countDocuments({ done: false }),
      LeaveRequest.find({ status: 'approved', from: { $lte: range.to }, to: { $gte: range.from } })
        .select('technicianId from to')
        .lean<{ technicianId: Types.ObjectId; from: string; to: string }[]>(),
      Booking.aggregate<{ count: number; total: number }>([
        { $match: { status: 'completed' } },
        { $addFields: { _doneAt: { $ifNull: ['$workCompletedAt', '$updatedAt'] } } },
        { $match: { _doneAt: { $gte: start, $lt: end } } },
        { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amount.total' } } },
      ]),
      Booking.aggregate<{ _id: string | null; amount: number; count: number }>([
        // Bills marked paid in one go; bookings with part payments are counted by their parts below.
        { $match: { paymentStatus: 'paid', paidAt: { $gte: start, $lt: end }, 'payments.0': { $exists: false } } },
        { $group: { _id: '$paidVia', amount: { $sum: '$amount.total' }, count: { $sum: 1 } } },
      ]),
      Booking.aggregate<{ _id: string; amount: number; count: number }>([
        { $match: { 'payments.date': { $gte: range.from, $lte: range.to } } },
        { $unwind: '$payments' },
        { $match: { 'payments.date': { $gte: range.from, $lte: range.to } } },
        { $group: { _id: '$payments.mode', amount: { $sum: '$payments.amount' }, count: { $sum: 1 } } },
      ]),
      Booking.aggregate<{ amount: number; count: number }>([
        { $match: { status: 'completed', paymentStatus: { $nin: ['paid', 'refunded'] } } },
        { $addFields: { _paid: { $sum: { $ifNull: ['$payments.amount', []] } } } },
        // Only bills with money still due (a ₹0 bill is nothing to collect) — matches Payment outstanding.
        { $addFields: { _due: { $max: [0, { $subtract: ['$amount.total', '$_paid'] }] } } },
        { $match: { _due: { $gt: 0 } } },
        { $group: { _id: null, amount: { $sum: '$_due' }, count: { $sum: 1 } } },
      ]),
      Expense.aggregate<{ _id: string; amount: number; count: number }>([
        { $match: { date: { $gte: range.from, $lte: range.to } } },
        { $group: { _id: '$mode', amount: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      MaterialIssue.aggregate<{ entries: number; technicians: Types.ObjectId[] }>([
        { $match: { date: { $gte: range.from, $lte: range.to } } },
        { $group: { _id: null, entries: { $sum: 1 }, technicians: { $addToSet: '$technicianId' } } },
      ]),
    ]);

    /* Leave days per technician, counted inside the range. */
    const leaveMap = new Map<string, { days: number; requests: number }>();
    for (const l of leaves) {
      const from = l.from > range.from ? l.from : range.from;
      const to = l.to < range.to ? l.to : range.to;
      if (to < from) continue;
      const id = String(l.technicianId);
      const row = leaveMap.get(id) ?? { days: 0, requests: 0 };
      row.days += daysInclusive(from, to);
      row.requests += 1;
      leaveMap.set(id, row);
    }
    const leaveNames = await namesOf([...leaveMap.keys()].map((id) => new Types.ObjectId(id)));
    const leaveRows = [...leaveMap.entries()]
      .map(([id, r]) => ({ technicianId: id, name: leaveNames.get(id) ?? 'Technician', days: r.days, requests: r.requests }))
      .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));

    /* Money received from customers: cash vs bank/UPI, by how the admin marked each booking paid. */
    const cash = { amount: 0, count: 0 };
    const bank = { amount: 0, count: 0 };
    const notSet = { amount: 0, count: 0 };
    const byMethod = paidRows
      .map((r) => {
        const key = r._id || 'unknown';
        const bucket = key === 'cash' ? 'cash' : key === 'pay_after' || key === 'unknown' ? 'notSet' : 'bank';
        const target = bucket === 'cash' ? cash : bucket === 'bank' ? bank : notSet;
        target.amount += r.amount;
        target.count += r.count;
        return { key, label: key === 'unknown' ? 'Not recorded' : methodLabel(key), bucket, amount: r.amount, count: r.count };
      })
      .sort((a, b) => b.amount - a.amount);
    // Part payments, by how each part came in.
    for (const r of partRows) {
      const key = r._id || 'cash';
      const bucket = key === 'cash' ? 'cash' : 'bank';
      const target = bucket === 'cash' ? cash : bank;
      target.amount += r.amount;
      target.count += r.count;
      const label = PART_MODE_LABELS[key] ?? key;
      const same = byMethod.find((m) => m.label === label);
      if (same) {
        same.amount += r.amount;
        same.count += r.count;
      } else byMethod.push({ key, label, bucket, amount: r.amount, count: r.count });
    }
    byMethod.sort((a, b) => b.amount - a.amount);

    const mode = (k: string) => expenseRows.find((r) => r._id === k);
    const inquiryCount = (s: string) => inquiryRows.find((r) => r._id === s)?.count ?? 0;

    const upcoming = (upcomingRaw as unknown as UpcomingLean[]).map((b) => ({
      id: String(b._id),
      ref: bookingRefOf(String(b._id)),
      status: b.status,
      date: b.schedule?.date,
      slot: b.schedule?.slot,
      time: b.schedule?.time,
      timeConfirmed: Boolean(b.scheduleConfirmedAt),
      serviceName: b.serviceId?.name ?? 'Service',
      customerName: b.customerId?.name ?? 'Customer',
      customerPhone: b.customerId?.phone,
      technicianName: b.technicianId?.name,
      address: b.address,
    }));

    res.json({
      range,
      today,
      customers: { total: customersTotal, newInRange: customersNew },
      upcoming: { days: UPCOMING_DAYS, count: upcomingCount, visits: upcoming },
      inquiries: {
        open: inquiryCount('new') + inquiryCount('follow_up'),
        new: inquiryCount('new'),
        followUpsDue: inquiriesDue,
        inRange: inquiriesInRange,
        converted: inquiryCount('converted'),
      },
      reminders: { overdue: remindersOverdue, today: remindersToday, open: remindersOpen },
      leave: { totalDays: leaveRows.reduce((s, r) => s + r.days, 0), technicians: leaveRows },
      bills: { count: bills[0]?.count ?? 0, total: bills[0]?.total ?? 0 },
      money: {
        received: cash.amount + bank.amount + notSet.amount,
        cash,
        bank,
        notSet,
        byMethod,
        unpaidCompleted: { amount: unpaidRows[0]?.amount ?? 0, count: unpaidRows[0]?.count ?? 0 },
      },
      expenses: {
        total: expenseRows.reduce((s, r) => s + r.amount, 0),
        count: expenseRows.reduce((s, r) => s + r.count, 0),
        cash: mode('cash')?.amount ?? 0,
        upi: mode('upi')?.amount ?? 0,
        bank: mode('bank')?.amount ?? 0,
      },
      material: { entries: materialRows[0]?.entries ?? 0, technicians: materialRows[0]?.technicians.length ?? 0 },
    });
  }),
);
