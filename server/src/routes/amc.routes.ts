import '../types/express';
import { Router, type Request, type Response } from 'express';
import { body, validationResult } from 'express-validator';
import { Types } from 'mongoose';
import { requireAuth, requireRole } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';
import { type ActivityNote } from '../middleware/activityLog';
import { Booking, PART_PAYMENT_MODES } from '../models/Booking';
import {
  CONTRACT_FREQUENCIES,
  Contract,
  FREQUENCY_MONTHS,
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  SupportCall,
  type ContractFrequency,
  type IContract,
  type ISupportCall,
} from '../models/Contract';
import { Inquiry } from '../models/Inquiry';
import { LeaveRequest } from '../models/LeaveRequest';
import { Reminder } from '../models/Reminder';
import { Staff, StaffAttendance } from '../models/Staff';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import { addDays, businessDayRange, daysInclusive, optionalObjectId, pageMeta, parsePaging, phoneDigits, searchRegex } from '../utils/adminList';
import { localDateKey, localTimeHHmm } from '../utils/dateKey';
import { BILL_FIELDS } from './office.routes';

/**
 * AMC contracts, support calls, clock-in and the reminders hub (mounted at /api/admin/amc, admin only):
 *
 *   GET    /contracts?state=all|active|expiring|expired|alerts|renewed|cancelled&days&q&page&limit
 *   POST   /contracts   GET|PATCH|DELETE /contracts/:id   POST /contracts/:id/renew
 *   POST   /contracts/:id/visits/:visitId { done, technicianName?, note? }
 *   POST   /contracts/:id/payments   DELETE /contracts/:id/payments/:paymentId
 *   GET    /contracts-outstanding?status=due|all|pending|partial|paid&q&page&limit
 *   GET    /schedule?days=30                     contract visits due (and overdue)
 *   GET    /support?status=active|open|in_progress|closed|all&from&to&q   POST /support   PATCH|DELETE /support/:id
 *   GET    /clock   POST /clock { action: in|out }   the signed-in admin's own attendance
 *   GET    /hub                                  counts for the Reminders hub and the dashboard
 */
export const amcRouter = Router();

const adminOnly = [requireAuth, requireRole('admin')];
const AMOUNT_MAX = 100_000_000;
const SOON_DAYS = 30;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FREQ_LABELS: Record<ContractFrequency, string> = {
  one_time: 'One time',
  monthly: 'Monthly',
  bi_monthly: 'Every 2 months',
  quarterly: 'Quarterly',
  four_monthly: 'Every 4 months',
  half_yearly: 'Half yearly',
  yearly: 'Yearly',
};
const MODE_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', cheque: 'Cheque' };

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
  return `${d} ${MONTHS[(m ?? 1) - 1] ?? ''} ${y}`;
}

function iso(value: Date | string | undefined | null): string | undefined {
  if (!value) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().replace(/\s+/g, ' ').slice(0, max);
  return t || undefined;
}

function longText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().slice(0, max);
  return t || undefined;
}

function phoneOf(v: unknown): string | undefined {
  const t = text(v, 20);
  if (!t) return undefined;
  const digits = t.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 13) throw new AppError(400, 'Enter a valid mobile number');
  return t;
}

function dayKey(v: unknown, label: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError(400, `Pick the ${label}`);
  return v;
}

async function adminName(id: string): Promise<string> {
  const user = await User.findById(id).select('name').lean<{ name?: string }>();
  return user?.name || 'Admin';
}

/** Same day `months` later (clamped to the month's last day). */
function addMonths(key: string, months: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

function visitPlan(from: string, to: string, frequency: ContractFrequency): string[] {
  const step = FREQUENCY_MONTHS[frequency];
  if (!step) return [from];
  const dates: string[] = [];
  for (let i = 0; i < 120; i++) {
    const d = addMonths(from, i * step);
    if (d > to) break;
    dates.push(d);
  }
  return dates;
}

function contractCode(n: number): string {
  return `AMC-${String(n).padStart(4, '0')}`;
}

type ContractState = 'active' | 'expiring' | 'expired' | 'renewed' | 'cancelled';

function stateOf(c: Pick<IContract, 'cancelled' | 'renewedToId' | 'toDate'>, today: string): ContractState {
  if (c.cancelled) return 'cancelled';
  if (c.renewedToId) return 'renewed';
  if (c.toDate < today) return 'expired';
  if (c.toDate <= addDays(today, SOON_DAYS)) return 'expiring';
  return 'active';
}

function contractJson(c: IContract, today = localDateKey()) {
  const paid = (c.payments ?? []).reduce((s, p) => s + (p.amount ?? 0), 0);
  const due = Math.max(0, Math.round((c.charges ?? 0) - paid));
  const visits = [...(c.visits ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  const next = visits.find((v) => !v.done);
  const state = stateOf(c, today);
  return {
    id: String(c._id),
    contractNo: c.contractNo,
    code: contractCode(c.contractNo),
    customerId: c.customerId ? String(c.customerId) : undefined,
    clientName: c.clientName,
    clientPhone: c.clientPhone,
    clientEmail: c.clientEmail,
    address: c.address,
    city: c.city,
    serviceName: c.serviceName,
    charges: c.charges,
    fromDate: c.fromDate,
    toDate: c.toDate,
    days: daysInclusive(c.fromDate, c.toDate),
    daysLeft: daysInclusive(today, c.toDate) - 1,
    frequency: c.frequency,
    frequencyLabel: FREQ_LABELS[c.frequency] ?? c.frequency,
    state,
    visits: visits.map((v) => ({ id: String(v._id), date: v.date, done: v.done, doneOn: v.doneOn, technicianName: v.technicianName, note: v.note })),
    visitsDone: visits.filter((v) => v.done).length,
    visitsTotal: visits.length,
    nextVisit: next?.date,
    technicianId: c.technicianId ? String(c.technicianId) : undefined,
    technicianName: c.technicianName,
    paid,
    due,
    payState: c.charges <= 0 || due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'pending',
    payments: (c.payments ?? []).map((p) => ({
      id: String(p._id),
      amount: p.amount,
      mode: p.mode,
      modeLabel: MODE_LABELS[p.mode] ?? p.mode,
      date: p.date,
      ref: p.ref,
      note: p.note,
      byName: p.byName || 'Admin',
    })),
    note: c.note,
    renewedFromId: c.renewedFromId ? String(c.renewedFromId) : undefined,
    renewedToId: c.renewedToId ? String(c.renewedToId) : undefined,
    createdBy: { id: String(c.createdBy), name: c.createdByName || 'Admin' },
    createdAt: iso(c.createdAt),
  };
}

function stateFilter(state: string, today: string): Record<string, unknown> {
  const soon = addDays(today, SOON_DAYS);
  const live = { cancelled: { $ne: true }, renewedToId: { $exists: false } };
  switch (state) {
    case 'active':
      return { ...live, toDate: { $gt: soon } };
    case 'expiring':
      return { ...live, toDate: { $gte: today, $lte: soon } };
    case 'expired':
      return { ...live, toDate: { $lt: today } };
    case 'alerts':
      return { ...live, toDate: { $lte: soon } };
    case 'renewed':
      return { cancelled: { $ne: true }, renewedToId: { $exists: true } };
    case 'cancelled':
      return { cancelled: true };
    default:
      return {};
  }
}

function searchFilter(q: unknown): Record<string, unknown> {
  const rx = searchRegex(q);
  if (!rx) return {};
  const digits = phoneDigits(q);
  const n = Number(String(q).replace(/\D/g, ''));
  return {
    $or: [
      { clientName: rx },
      { address: rx },
      { city: rx },
      { serviceName: rx },
      ...(digits ? [{ clientPhone: new RegExp(digits) }] : [{ clientPhone: rx }]),
      ...(Number.isInteger(n) && n > 0 && n < 1_000_000 ? [{ contractNo: n }] : []),
    ],
  };
}

amcRouter.get(
  '/contracts',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const today = localDateKey();
    const state = typeof query.state === 'string' ? query.state : 'all';
    const base = searchFilter(query.q);
    const filter = { ...base, ...stateFilter(state, today) };
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const sort: Record<string, 1 | -1> =
      state === 'alerts' || state === 'expiring' || state === 'expired' ? { toDate: 1, contractNo: 1 } : { toDate: -1, contractNo: -1 };
    const keys = ['all', 'active', 'expiring', 'expired', 'alerts', 'renewed', 'cancelled'];
    const [items, total, ...countList] = await Promise.all([
      Contract.find(filter).sort(sort).skip(paging.skip).limit(paging.limit),
      Contract.countDocuments(filter),
      ...keys.map((k) => Contract.countDocuments({ ...base, ...stateFilter(k, today) })),
    ]);
    const counts = Object.fromEntries(keys.map((k, i) => [k, countList[i] as unknown as number]));
    res.json({ contracts: (items as IContract[]).map((c) => contractJson(c, today)), counts, soonDays: SOON_DAYS, ...pageMeta(total as number, paging) });
  }),
);

amcRouter.get(
  '/contracts/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const c = id ? await Contract.findById(id) : null;
    if (!c) throw new AppError(404, 'Contract not found');
    res.json({ contract: contractJson(c) });
  }),
);

async function applyContract(t: Record<string, unknown>, b: Record<string, unknown>, partial: boolean, current?: IContract) {
  const unset: Record<string, 1> = {};
  const setOpt = (key: string, value: unknown) => {
    if (value === undefined) {
      if (partial) unset[key] = 1;
    } else t[key] = value;
  };
  if (!partial || b.clientName !== undefined) {
    const v = text(b.clientName, 120);
    if (!v) throw new AppError(400, 'Write the client name');
    t.clientName = v;
  }
  if (!partial || b.serviceName !== undefined) {
    const v = text(b.serviceName, 100);
    if (!v) throw new AppError(400, 'Write the service (e.g. General Pest Control)');
    t.serviceName = v;
  }
  if (!partial || b.charges !== undefined) {
    const n = Math.round(Number(b.charges));
    if (!Number.isFinite(n) || n < 0 || n > AMOUNT_MAX) throw new AppError(400, 'Enter the contract charges in ₹');
    t.charges = n;
  }
  const from = !partial || b.fromDate !== undefined ? dayKey(b.fromDate, 'start date') : current?.fromDate;
  const to = !partial || b.toDate !== undefined ? dayKey(b.toDate, 'end date') : current?.toDate;
  if (!from) throw new AppError(400, 'Pick the start date');
  if (!to) throw new AppError(400, 'Pick the end date');
  if (to < from) throw new AppError(400, 'The end date must be after the start date');
  if (daysInclusive(from, to) > 366 * 5) throw new AppError(400, 'A contract can run at most 5 years');
  t.fromDate = from;
  t.toDate = to;
  if (!partial || b.frequency !== undefined) {
    const f = typeof b.frequency === 'string' && (CONTRACT_FREQUENCIES as readonly string[]).includes(b.frequency) ? b.frequency : 'quarterly';
    t.frequency = f;
  }
  if (!partial || b.clientPhone !== undefined) setOpt('clientPhone', phoneOf(b.clientPhone));
  if (!partial || b.clientEmail !== undefined) {
    const v = text(b.clientEmail, 120);
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new AppError(400, 'Enter a valid email');
    setOpt('clientEmail', v?.toLowerCase());
  }
  if (!partial || b.address !== undefined) setOpt('address', longText(b.address, 400));
  if (!partial || b.city !== undefined) setOpt('city', text(b.city, 60));
  if (!partial || b.note !== undefined) setOpt('note', longText(b.note, 1000));
  if (!partial || b.customerId !== undefined) setOpt('customerId', optionalObjectId(b.customerId, 'customer'));
  if (!partial || b.technicianId !== undefined || b.technicianName !== undefined) {
    const techId = optionalObjectId(b.technicianId, 'technician');
    let name = text(b.technicianName, 80);
    if (techId) {
      const tech = await User.findOne({ _id: techId, role: 'technician' }).select('name').lean<{ name?: string }>();
      if (!tech) throw new AppError(404, 'Technician not found');
      name = tech.name;
    }
    setOpt('technicianId', techId);
    setOpt('technicianName', name);
  }
  // Visit plan: built from the dates and frequency; visits already done are kept.
  const freq = (t.frequency as ContractFrequency | undefined) ?? current?.frequency ?? 'quarterly';
  const planChanged = !current || current.fromDate !== from || current.toDate !== to || current.frequency !== freq;
  if (planChanged) {
    const done = (current?.visits ?? []).filter((v) => v.done);
    const doneDates = new Set(done.map((v) => v.date));
    const planned = visitPlan(from, to, freq).filter((d) => !doneDates.has(d));
    t.visits = [
      ...done.map((v) => ({ _id: v._id, date: v.date, done: true, doneOn: v.doneOn, technicianName: v.technicianName, note: v.note })),
      ...planned.map((d) => ({ date: d, done: false })),
    ].sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  return unset;
}

amcRouter.post(
  '/contracts',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const doc: Record<string, unknown> = { cancelled: false, payments: [] };
    await applyContract(doc, request.body as Record<string, unknown>, false);
    const last = await Contract.findOne().sort({ contractNo: -1 }).select('contractNo').lean<{ contractNo?: number }>();
    const c = await Contract.create({
      ...doc,
      contractNo: (last?.contractNo ?? 0) + 1,
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    noteActivity(res, { summary: `Added contract ${contractCode(c.contractNo)} — ${c.clientName}, ${c.serviceName}, ${rupee(c.charges)}`, targetId: String(c._id), targetType: 'contract', targetLabel: contractCode(c.contractNo) });
    res.status(201).json({ contract: contractJson(c) });
  }),
);

amcRouter.patch(
  '/contracts/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const c = id ? await Contract.findById(id) : null;
    if (!c) throw new AppError(404, 'Contract not found');
    const b = request.body as Record<string, unknown>;
    const set: Record<string, unknown> = {};
    const unset = await applyContract(set, b, true, c);
    if (b.cancelled !== undefined) {
      const cancel = b.cancelled === true || b.cancelled === 'true';
      set.cancelled = cancel;
      if (cancel) set.cancelledAt = new Date();
      else unset.cancelledAt = 1;
    }
    await Contract.updateOne({ _id: c._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
    const fresh = (await Contract.findById(c._id))!;
    noteActivity(res, {
      summary: `${b.cancelled === true ? 'Cancelled' : 'Updated'} contract ${contractCode(fresh.contractNo)} — ${fresh.clientName}`,
      targetId: String(fresh._id),
      targetType: 'contract',
      targetLabel: contractCode(fresh.contractNo),
    });
    res.json({ contract: contractJson(fresh) });
  }),
);

amcRouter.delete(
  '/contracts/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const c = id ? await Contract.findByIdAndDelete(id) : null;
    if (!c) throw new AppError(404, 'Contract not found');
    await Contract.updateMany({ renewedToId: c._id }, { $unset: { renewedToId: 1 } });
    noteActivity(res, { summary: `Deleted contract ${contractCode(c.contractNo)} — ${c.clientName}`, targetId: String(c._id), targetType: 'contract', targetLabel: contractCode(c.contractNo) });
    res.json({ ok: true });
  }),
);


/** `YYYY-MM-DD` plus whole months (the day is clamped to the month's length). */
function addMonthsKey(key: string, months: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Whole months from `from` to `to` when `to` is the day before a month boundary (10 Dec → 9 Dec = 12), else 0. */
function monthsSpan(from: string, to: string): number {
  for (let n = 1; n <= 60; n += 1) {
    const end = addDays(addMonthsKey(from, n), -1);
    if (end === to) return n;
    if (end > to) return 0;
  }
  return 0;
}

amcRouter.post(
  '/contracts/:id/renew',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const old = id ? await Contract.findById(id) : null;
    if (!old) throw new AppError(404, 'Contract not found');
    if (old.cancelled) throw new AppError(400, 'This contract was cancelled.');
    if (old.renewedToId) throw new AppError(400, 'This contract is already renewed.');
    const b = request.body as Record<string, unknown>;
    const from = dayKey(b.fromDate, 'start date') ?? addDays(old.toDate, 1);
    // A contract of whole months (1 year = 10 Dec → 9 Dec next year) renews for the same months, so a leap
    // year does not end it a day early; any other length keeps the same number of days.
    const wholeMonths = monthsSpan(old.fromDate, old.toDate);
    const length = daysInclusive(old.fromDate, old.toDate);
    const to = dayKey(b.toDate, 'end date') ?? (wholeMonths ? addDays(addMonthsKey(from, wholeMonths), -1) : addDays(from, length - 1));
    const doc: Record<string, unknown> = { cancelled: false, payments: [] };
    await applyContract(
      doc,
      {
        clientName: old.clientName,
        clientPhone: old.clientPhone,
        clientEmail: old.clientEmail,
        address: old.address,
        city: old.city,
        serviceName: old.serviceName,
        charges: b.charges !== undefined && b.charges !== '' ? b.charges : old.charges,
        fromDate: from,
        toDate: to,
        frequency: old.frequency,
        technicianId: old.technicianId ? String(old.technicianId) : undefined,
        technicianName: old.technicianName,
        customerId: old.customerId ? String(old.customerId) : undefined,
        note: old.note,
      },
      false,
    );
    const last = await Contract.findOne().sort({ contractNo: -1 }).select('contractNo').lean<{ contractNo?: number }>();
    const next = await Contract.create({
      ...doc,
      contractNo: (last?.contractNo ?? 0) + 1,
      renewedFromId: old._id,
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    await Contract.updateOne({ _id: old._id }, { $set: { renewedToId: next._id } });
    noteActivity(res, {
      summary: `Renewed contract ${contractCode(old.contractNo)} → ${contractCode(next.contractNo)} — ${next.clientName}, ${dayLabel(next.fromDate)} to ${dayLabel(next.toDate)}, ${rupee(next.charges)}`,
      targetId: String(next._id),
      targetType: 'contract',
      targetLabel: contractCode(next.contractNo),
    });
    res.status(201).json({ contract: contractJson(next) });
  }),
);

amcRouter.post(
  '/contracts/:id/visits/:visitId',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const c = id ? await Contract.findById(id) : null;
    if (!c) throw new AppError(404, 'Contract not found');
    const v = c.visits.find((x) => String(x._id) === request.params.visitId);
    if (!v) throw new AppError(404, 'Visit not found');
    const b = request.body as Record<string, unknown>;
    const done = b.done === true || b.done === 'true';
    v.done = done;
    v.doneOn = done ? dayKey(b.doneOn, 'visit day') ?? localDateKey() : undefined;
    if (b.technicianName !== undefined) v.technicianName = text(b.technicianName, 80);
    else if (done && !v.technicianName) v.technicianName = c.technicianName;
    if (b.note !== undefined) v.note = longText(b.note, 300);
    if (b.date !== undefined && !done) {
      const d = dayKey(b.date, 'visit day');
      if (d) v.date = d;
    }
    await c.save();
    noteActivity(res, {
      summary: `${done ? 'Visit done' : 'Visit reopened'} for contract ${contractCode(c.contractNo)} — ${c.clientName}, ${dayLabel(v.date)}`,
      targetId: String(c._id),
      targetType: 'contract',
      targetLabel: contractCode(c.contractNo),
    });
    res.json({ contract: contractJson(c) });
  }),
);

amcRouter.post(
  '/contracts/:id/payments',
  ...adminOnly,
  body('amount').isFloat({ min: 1, max: AMOUNT_MAX }).withMessage('Enter the amount received'),
  body('mode').isIn([...PART_PAYMENT_MODES]).withMessage('Pick how the client paid'),
  body('date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Pick the date the money came'),
  (req, res, next) => runValidation(req, res, next),
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const c = id ? await Contract.findById(id) : null;
    if (!c) throw new AppError(404, 'Contract not found');
    const paid = (c.payments ?? []).reduce((s, p) => s + p.amount, 0);
    const due = Math.max(0, Math.round(c.charges - paid));
    const amount = Math.round(Number(request.body.amount));
    if (due <= 0) throw new AppError(400, 'This contract is already fully paid.');
    if (amount > due) throw new AppError(400, `Only ${rupee(due)} is due on this contract.`);
    const date = request.body.date as string;
    if (date > localDateKey()) throw new AppError(400, 'The payment date can’t be in the future.');
    c.payments.push({
      amount,
      mode: request.body.mode,
      date,
      ref: text(request.body.ref, 120),
      note: text(request.body.note, 300),
      by: new Types.ObjectId(request.user!.id),
      byName: await adminName(request.user!.id),
      at: new Date(),
    } as never);
    await c.save();
    const json = contractJson(c);
    noteActivity(res, {
      summary: `Recorded ${rupee(amount)} (${MODE_LABELS[request.body.mode] ?? request.body.mode}) on contract ${contractCode(c.contractNo)}${json.due > 0 ? ` — ${rupee(json.due)} still due` : ' — fully paid'}`,
      targetId: String(c._id),
      targetType: 'contract',
      targetLabel: contractCode(c.contractNo),
    });
    res.status(201).json({ contract: json, bill: contractBill(c) });
  }),
);

amcRouter.delete(
  '/contracts/:id/payments/:paymentId',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'contract');
    const c = id ? await Contract.findById(id) : null;
    if (!c) throw new AppError(404, 'Contract not found');
    const p = c.payments.find((x) => String(x._id) === request.params.paymentId);
    if (!p) throw new AppError(404, 'Payment not found');
    c.payments = c.payments.filter((x) => String(x._id) !== request.params.paymentId);
    await c.save();
    noteActivity(res, { summary: `Removed payment ${rupee(p.amount)} from contract ${contractCode(c.contractNo)}`, targetId: String(c._id), targetType: 'contract', targetLabel: contractCode(c.contractNo) });
    res.json({ contract: contractJson(c), bill: contractBill(c) });
  }),
);

/** A contract in the same shape as a job's bill (Payment outstanding). */
function contractBill(c: IContract, today = localDateKey()) {
  const j = contractJson(c, today);
  return {
    id: j.id,
    kind: 'contract' as const,
    ref: j.code,
    invoiceNumber: j.code,
    billDate: c.fromDate,
    daysOld: c.fromDate <= today ? daysInclusive(c.fromDate, today) - 1 : 0,
    customer: { id: j.customerId ?? '', name: c.clientName, phone: c.clientPhone, city: c.city },
    serviceName: `${c.serviceName} (AMC)`,
    taxable: c.charges,
    gst: 0,
    gstPercent: 0,
    total: c.charges,
    paid: j.paid,
    due: j.due,
    state: j.payState,
    payments: j.payments,
  };
}

amcRouter.get(
  '/contracts-outstanding',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const status = typeof query.status === 'string' ? query.status : 'due';
    const today = localDateKey();
    // A contract's bill is due once it has started (a renewal for next year is not owed yet).
    const all = await Contract.find({ cancelled: { $ne: true }, charges: { $gt: 0 }, fromDate: { $lte: today }, ...searchFilter(query.q) }).sort({ fromDate: 1 });
    const bills = all.map((c) => contractBill(c, today));
    const pick = (s: string) => (s === 'due' ? bills.filter((b) => b.due > 0) : s === 'all' ? bills : bills.filter((b) => b.state === s));
    const rows = pick(status);
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const sum = (list: typeof bills) => ({
      total: list.reduce((s, b) => s + b.total, 0),
      paid: list.reduce((s, b) => s + b.paid, 0),
      due: list.reduce((s, b) => s + b.due, 0),
    });
    const t = sum(rows);
    res.json({
      view: 'due',
      bills: rows.slice(paging.skip, paging.skip + paging.limit),
      totals: {
        bills: rows.length,
        ...t,
        counts: { due: pick('due').length, all: bills.length, pending: pick('pending').length, partial: pick('partial').length, paid: pick('paid').length },
      },
      ...pageMeta(rows.length, paging),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Service schedule (contract visits)                                  */
/* ------------------------------------------------------------------ */

amcRouter.get(
  '/schedule',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const days = Math.min(120, Math.max(1, Number(query.days) || 30));
    const today = localDateKey();
    const until = addDays(today, days);
    const showDone = query.done === 'true';
    const rows = await Contract.aggregate<{
      _id: Types.ObjectId;
      contractNo: number;
      clientName: string;
      clientPhone?: string;
      address?: string;
      city?: string;
      serviceName: string;
      technicianName?: string;
      visit: { _id: Types.ObjectId; date: string; done: boolean; doneOn?: string; technicianName?: string; note?: string };
    }>([
      { $match: { cancelled: { $ne: true }, ...searchFilter(query.q) } },
      { $unwind: '$visits' },
      {
        $match: showDone
          ? { 'visits.done': true, 'visits.doneOn': { $gte: addDays(today, -days) } }
          : { 'visits.done': false, 'visits.date': { $lte: until } },
      },
      { $sort: { 'visits.date': showDone ? -1 : 1 } },
      { $limit: 300 },
      { $project: { contractNo: 1, clientName: 1, clientPhone: 1, address: 1, city: 1, serviceName: 1, technicianName: 1, visit: '$visits' } },
    ]);
    const list = rows.map((r) => ({
      contractId: String(r._id),
      contractNo: r.contractNo,
      code: contractCode(r.contractNo),
      clientName: r.clientName,
      clientPhone: r.clientPhone,
      address: [r.address, r.city].filter(Boolean).join(', '),
      serviceName: r.serviceName,
      technicianName: r.visit.technicianName ?? r.technicianName,
      visitId: String(r.visit._id),
      date: r.visit.date,
      done: r.visit.done,
      doneOn: r.visit.doneOn,
      note: r.visit.note,
      when: r.visit.done ? 'done' : r.visit.date < today ? 'overdue' : r.visit.date === today ? 'today' : 'upcoming',
    }));
    res.json({
      today,
      days,
      visits: list,
      counts: {
        overdue: list.filter((v) => v.when === 'overdue').length,
        today: list.filter((v) => v.when === 'today').length,
        upcoming: list.filter((v) => v.when === 'upcoming').length,
        done: list.filter((v) => v.when === 'done').length,
      },
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Support calls                                                       */
/* ------------------------------------------------------------------ */

function callJson(s: ISupportCall) {
  return {
    id: String(s._id),
    callNo: s.callNo,
    code: `SC-${String(s.callNo).padStart(4, '0')}`,
    customerId: s.customerId ? String(s.customerId) : undefined,
    contractId: s.contractId ? String(s.contractId) : undefined,
    bookingId: s.bookingId ? String(s.bookingId) : undefined,
    clientName: s.clientName,
    clientPhone: s.clientPhone,
    address: s.address,
    issue: s.issue,
    category: s.category,
    priority: s.priority,
    status: s.status,
    technicianId: s.technicianId ? String(s.technicianId) : undefined,
    technicianName: s.technicianName,
    openedOn: s.openedOn,
    closedAt: iso(s.closedAt),
    resolution: s.resolution,
    createdBy: { id: String(s.createdBy), name: s.createdByName || 'Admin' },
    createdAt: iso(s.createdAt),
  };
}

amcRouter.get(
  '/support',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const status = typeof query.status === 'string' ? query.status : 'active';
    const base: Record<string, unknown> = {};
    const rx = searchRegex(query.q);
    if (rx) {
      const digits = phoneDigits(query.q);
      base.$or = [{ clientName: rx }, { issue: rx }, { address: rx }, { technicianName: rx }, ...(digits ? [{ clientPhone: new RegExp(digits) }] : [])];
    }
    const from = dayKey(query.from, 'start date');
    const to = dayKey(query.to, 'end date');
    if (from && to) base.openedOn = { $gte: from, $lte: to };
    const conds: Record<string, Record<string, unknown>> = {
      active: { status: { $ne: 'closed' } },
      open: { status: 'open' },
      in_progress: { status: 'in_progress' },
      closed: { status: 'closed' },
      all: {},
    };
    const cond = conds[status];
    if (!cond) throw new AppError(400, 'Unknown status');
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const filter = { ...base, ...cond };
    const keys = Object.keys(conds);
    const [items, total, ...countList] = await Promise.all([
      SupportCall.find(filter).sort(status === 'closed' ? { closedAt: -1 } : { priority: -1, openedOn: 1, callNo: 1 }).skip(paging.skip).limit(paging.limit),
      SupportCall.countDocuments(filter),
      ...keys.map((k) => SupportCall.countDocuments({ ...base, ...conds[k] })),
    ]);
    const counts = Object.fromEntries(keys.map((k, i) => [k, countList[i] as unknown as number]));
    res.json({ calls: (items as ISupportCall[]).map(callJson), counts, ...pageMeta(total as number, paging) });
  }),
);

async function applyCall(t: Record<string, unknown>, b: Record<string, unknown>, partial: boolean, current?: ISupportCall) {
  const unset: Record<string, 1> = {};
  const setOpt = (key: string, value: unknown) => {
    if (value === undefined) {
      if (partial) unset[key] = 1;
    } else t[key] = value;
  };
  if (!partial || b.clientName !== undefined) {
    const v = text(b.clientName, 120);
    if (!v) throw new AppError(400, 'Write the client name');
    t.clientName = v;
  }
  if (!partial || b.issue !== undefined) {
    const v = longText(b.issue, 1000);
    if (!v || v.length < 3) throw new AppError(400, 'Write the problem in a few words');
    t.issue = v;
  }
  if (!partial || b.clientPhone !== undefined) setOpt('clientPhone', phoneOf(b.clientPhone));
  if (!partial || b.address !== undefined) setOpt('address', longText(b.address, 400));
  if (!partial || b.category !== undefined)
    t.category = typeof b.category === 'string' && (SUPPORT_CATEGORIES as readonly string[]).includes(b.category) ? b.category : 'complaint';
  if (!partial || b.priority !== undefined)
    t.priority = typeof b.priority === 'string' && (SUPPORT_PRIORITIES as readonly string[]).includes(b.priority) ? b.priority : 'normal';
  if (!partial || b.openedOn !== undefined) {
    const d = dayKey(b.openedOn, 'date') ?? localDateKey();
    if (d > localDateKey()) throw new AppError(400, 'The call date can’t be in the future.');
    t.openedOn = d;
  }
  if (!partial || b.contractId !== undefined) setOpt('contractId', optionalObjectId(b.contractId, 'contract'));
  if (!partial || b.technicianId !== undefined || b.technicianName !== undefined) {
    const techId = optionalObjectId(b.technicianId, 'technician');
    let name = text(b.technicianName, 80);
    if (techId) {
      const tech = await User.findOne({ _id: techId, role: 'technician' }).select('name').lean<{ name?: string }>();
      if (!tech) throw new AppError(404, 'Technician not found');
      name = tech.name;
    }
    setOpt('technicianId', techId);
    setOpt('technicianName', name);
  }
  if (!partial || b.resolution !== undefined) setOpt('resolution', longText(b.resolution, 1000));
  if (b.status !== undefined) {
    if (!(SUPPORT_STATUSES as readonly string[]).includes(String(b.status))) throw new AppError(400, 'Unknown status');
    t.status = b.status;
    if (b.status === 'closed' && current?.status !== 'closed') t.closedAt = new Date();
    if (b.status !== 'closed') unset.closedAt = 1;
  }
  return unset;
}

amcRouter.post(
  '/support',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const doc: Record<string, unknown> = { status: 'open' };
    await applyCall(doc, request.body as Record<string, unknown>, false);
    const last = await SupportCall.findOne().sort({ callNo: -1 }).select('callNo').lean<{ callNo?: number }>();
    const call = await SupportCall.create({ ...doc, callNo: (last?.callNo ?? 0) + 1, createdBy: new Types.ObjectId(request.user!.id), createdByName: await adminName(request.user!.id) });
    noteActivity(res, { summary: `Opened support call SC-${String(call.callNo).padStart(4, '0')} — ${call.clientName}`, targetId: String(call._id), targetType: 'support', targetLabel: call.clientName });
    res.status(201).json({ call: callJson(call) });
  }),
);

amcRouter.patch(
  '/support/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'call');
    const call = id ? await SupportCall.findById(id) : null;
    if (!call) throw new AppError(404, 'Support call not found');
    const set: Record<string, unknown> = {};
    const unset = await applyCall(set, request.body as Record<string, unknown>, true, call);
    await SupportCall.updateOne({ _id: call._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
    const fresh = (await SupportCall.findById(call._id))!;
    noteActivity(res, {
      summary: `${set.status === 'closed' ? 'Closed' : 'Updated'} support call SC-${String(fresh.callNo).padStart(4, '0')} — ${fresh.clientName}`,
      targetId: String(fresh._id),
      targetType: 'support',
      targetLabel: fresh.clientName,
    });
    res.json({ call: callJson(fresh) });
  }),
);

amcRouter.delete(
  '/support/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'call');
    const call = id ? await SupportCall.findByIdAndDelete(id) : null;
    if (!call) throw new AppError(404, 'Support call not found');
    noteActivity(res, { summary: `Deleted support call SC-${String(call.callNo).padStart(4, '0')} — ${call.clientName}`, targetId: String(call._id), targetType: 'support', targetLabel: call.clientName });
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Clock in / out (the signed-in admin as office staff)                */
/* ------------------------------------------------------------------ */

async function myStaff(userId: string, create: boolean) {
  let staff = await Staff.findOne({ userId: new Types.ObjectId(userId) });
  if (!staff && create) {
    const user = await User.findById(userId).select('name phone email');
    const last = await Staff.findOne().sort({ empNo: -1 }).select('empNo').lean<{ empNo?: number }>();
    staff = await Staff.create({
      empNo: (last?.empNo ?? 0) + 1,
      name: user?.name || 'Admin',
      phone: user?.phone,
      email: user?.email,
      designation: 'Administrator',
      active: true,
      userId: new Types.ObjectId(userId),
      createdBy: new Types.ObjectId(userId),
    });
  }
  return staff;
}

async function clockJson(userId: string) {
  const staff = await myStaff(userId, false);
  const today = localDateKey();
  const att = staff ? await StaffAttendance.findOne({ staffId: staff._id, date: today }) : null;
  return {
    today,
    staff: staff ? { id: String(staff._id), code: `S-${String(staff.empNo).padStart(3, '0')}`, name: staff.name, designation: staff.designation } : null,
    attendance: att ? { status: att.status, inTime: att.inTime, outTime: att.outTime } : { status: 'not_marked' },
    clockedIn: Boolean(att && att.inTime && !att.outTime),
  };
}

amcRouter.get(
  '/clock',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    res.json(await clockJson(request.user!.id));
  }),
);

amcRouter.post(
  '/clock',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const action = request.body?.action === 'out' ? 'out' : 'in';
    const staff = (await myStaff(request.user!.id, true))!;
    const today = localDateKey();
    const now = localTimeHHmm();
    const att = await StaffAttendance.findOne({ staffId: staff._id, date: today });
    if (action === 'in') {
      if (att?.inTime && !att.outTime) throw new AppError(400, `Already clocked in at ${att.inTime}.`);
      await StaffAttendance.findOneAndUpdate(
        { staffId: staff._id, date: today },
        { $set: { status: 'present', inTime: att?.inTime ?? now, markedBy: new Types.ObjectId(request.user!.id) }, $unset: { outTime: 1 } },
        { upsert: true },
      );
    } else {
      if (!att?.inTime) throw new AppError(400, 'Clock in first.');
      await StaffAttendance.updateOne({ _id: att._id }, { $set: { outTime: now } });
    }
    noteActivity(res, { summary: `${staff.name} clocked ${action} at ${now}`, targetId: String(staff._id), targetType: 'staff', targetLabel: staff.name });
    res.json(await clockJson(request.user!.id));
  }),
);

/* ------------------------------------------------------------------ */
/* Reminders hub + dashboard counts                                    */
/* ------------------------------------------------------------------ */

amcRouter.get(
  '/hub',
  ...adminOnly,
  asyncHandler(async (_request, res) => {
    const today = localDateKey();
    const monthStart = `${today.slice(0, 7)}-01`;
    const week = addDays(today, 7);
    const { start: dayStart, end: dayEnd } = businessDayRange(today, today);
    const { start: monthStartAt } = businessDayRange(monthStart, today);
    const [
      remOpen,
      remToday,
      remOverdue,
      expiring,
      expired,
      activeContracts,
      jobDue,
      contractRows,
      visitRows,
      bookingsToday,
      invoiceRows,
      unassignedOpen,
      openVisitsToday,
      supportOpen,
      supportClosedMonth,
      supportOpenedMonth,
      customersTotal,
      customersNew,
      inquiriesNew,
      inquiriesFollow,
      inquiriesDueToday,
      staffActive,
      techniciansTotal,
      leavePending,
      leaveToday,
      allTimeRows,
      bookingsAll,
    ] = await Promise.all([
      Reminder.countDocuments({ done: false }),
      Reminder.countDocuments({ done: false, dueDate: today }),
      Reminder.countDocuments({ done: false, dueDate: { $lt: today } }),
      Contract.countDocuments(stateFilter('expiring', today)),
      // Same rule as Contracts → "Follow up" / "Ended": every ended contract not renewed or cancelled.
      Contract.countDocuments(stateFilter('expired', today)),
      Contract.countDocuments({ cancelled: { $ne: true }, renewedToId: { $exists: false }, toDate: { $gte: today } }),
      Booking.aggregate<{ count: number; due: number }>([
        { $match: { status: 'completed', paymentStatus: { $nin: ['paid', 'refunded'] } } },
        ...BILL_FIELDS,
        { $match: { _due: { $gt: 0 } } },
        { $group: { _id: null, count: { $sum: 1 }, due: { $sum: '$_due' } } },
      ]),
      Contract.find({ cancelled: { $ne: true }, charges: { $gt: 0 }, fromDate: { $lte: today } }).select('charges payments').lean<{ charges: number; payments?: { amount: number }[] }[]>(),
      Contract.aggregate<{ overdue: number; week: number }>([
        { $match: { cancelled: { $ne: true } } },
        { $unwind: '$visits' },
        { $match: { 'visits.done': false, 'visits.date': { $lte: week } } },
        { $group: { _id: null, overdue: { $sum: { $cond: [{ $lt: ['$visits.date', today] }, 1, 0] } }, week: { $sum: 1 } } },
      ]),
      Booking.countDocuments({ 'schedule.date': today, status: { $nin: ['cancelled'] } }),
      // Bill date as on the Invoices page (BILL_FIELDS._billAt: work completed, else last update).
      Booking.aggregate<{ today: number; month: number }>([
        { $match: { status: 'completed' } },
        ...BILL_FIELDS,
        { $match: { _billAt: { $gte: monthStartAt, $lt: dayEnd } } },
        { $group: { _id: null, month: { $sum: 1 }, today: { $sum: { $cond: [{ $gte: ['$_billAt', dayStart] }, 1, 0] } } } },
      ]),
      // Services desk: open bookings with no technician yet, and open visits today (same as /office/desk).
      Booking.countDocuments({ status: { $in: ['pending', 'confirmed'] }, technicianId: null }),
      Booking.countDocuments({ status: { $in: ['pending', 'confirmed', 'in_progress', 'awaiting_verification'] }, 'schedule.date': today }),
      SupportCall.countDocuments({ status: { $ne: 'closed' } }),
      SupportCall.countDocuments({ status: 'closed', closedAt: { $gte: monthStartAt } }),
      SupportCall.countDocuments({ openedOn: { $gte: monthStart, $lte: today } }),
      User.countDocuments({ role: 'customer' }),
      User.countDocuments({ role: 'customer', createdAt: { $gte: monthStartAt } }),
      Inquiry.countDocuments({ status: 'new' }),
      Inquiry.countDocuments({ status: 'follow_up' }),
      Inquiry.countDocuments({ status: { $in: ['new', 'follow_up'] }, followUpDate: { $lte: today } }),
      Staff.countDocuments({}),
      User.countDocuments({ role: 'technician' }),
      LeaveRequest.countDocuments({ status: 'pending' }),
      LeaveRequest.countDocuments({ status: 'approved', from: { $lte: today }, to: { $gte: today } }),
      // Same revenue rule as the dashboard: completed jobs, amount incl. GST, cancelled never counts.
      Booking.aggregate<{ revenue: number; jobs: number }>([
        { $match: { status: 'completed' } },
        { $group: { _id: null, revenue: { $sum: { $ifNull: ['$amount.total', 0] } }, jobs: { $sum: 1 } } },
      ]),
      Booking.countDocuments({}),
    ]);
    const contractDue = contractRows.reduce(
      (acc, c) => {
        const due = Math.max(0, c.charges - (c.payments ?? []).reduce((s, p) => s + p.amount, 0));
        if (due > 0) {
          acc.count += 1;
          acc.due += due;
        }
        return acc;
      },
      { count: 0, due: 0 },
    );
    res.json({
      today,
      soonDays: SOON_DAYS,
      personal: { open: remOpen, today: remToday, overdue: remOverdue },
      renewals: { expiring, expired, total: expiring + expired },
      payments: {
        count: (jobDue[0]?.count ?? 0) + contractDue.count,
        due: Math.round((jobDue[0]?.due ?? 0) + contractDue.due),
        jobs: jobDue[0]?.count ?? 0,
        contracts: contractDue.count,
      },
      service: {
        contractVisits: visitRows[0]?.week ?? 0,
        overdue: visitRows[0]?.overdue ?? 0,
        bookingsToday,
        total: (visitRows[0]?.week ?? 0) + bookingsToday,
        unassigned: unassignedOpen,
        openToday: openVisitsToday,
      },
      invoices: { today: invoiceRows[0]?.today ?? 0, month: invoiceRows[0]?.month ?? 0 },
      support: { open: supportOpen, closedMonth: supportClosedMonth, openedMonth: supportOpenedMonth },
      customers: { total: customersTotal, newMonth: customersNew },
      contracts: { active: activeContracts },
      inquiries: { new: inquiriesNew, followUp: inquiriesFollow, dueToday: inquiriesDueToday, open: inquiriesNew + inquiriesFollow },
      employees: { staff: staffActive, technicians: techniciansTotal, total: staffActive + techniciansTotal },
      leave: { pending: leavePending, onLeaveToday: leaveToday },
      allTime: { revenue: Math.round(allTimeRows[0]?.revenue ?? 0), completedJobs: allTimeRows[0]?.jobs ?? 0, bookings: bookingsAll },
    });
  }),
);
