import '../types/express';
import { Router, type Request, type Response } from 'express';
import { body, validationResult } from 'express-validator';
import { Types, type PipelineStage } from 'mongoose';
import { requireAuth, requireRole } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';
import { bookingRefOf, type ActivityNote } from '../middleware/activityLog';
import { AppContent, DEFAULT_APP_CONFIG } from '../models/AppContent';
import { AUDIT_ACTIVITY, AUDIT_STATUSES, AuditReport, type IAuditReport } from '../models/AuditReport';
import { Booking, PART_PAYMENT_MODES, type IBooking } from '../models/Booking';
import { LeaveRequest } from '../models/LeaveRequest';
import { Service } from '../models/Service';
import { STAFF_ATTENDANCE, Staff, StaffAttendance, type IStaff, type IStaffAttendance } from '../models/Staff';
import { TechnicianAttendance } from '../models/TechnicianAttendance';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import {
  addDays,
  businessDayRange,
  optionalObjectId,
  pageMeta,
  parseDateRange,
  parsePaging,
  phoneDigits,
  searchRegex,
  startOfBusinessDay,
} from '../utils/adminList';
import { priceBooking } from '../utils/booking';
import { getBusinessSettings } from '../utils/businessSettings';
import { localDateKey } from '../utils/dateKey';

/**
 * Office tools for the admin (mounted at /api/admin/office, admin only):
 *
 *   GET    /desk                                   counts for the Services hub
 *   GET    /outstanding?view=due|range&from&to&status&q&page&limit   bills: total, paid, outstanding
 *   POST   /payments/:bookingId                    record a part payment { amount, mode, date, ref?, note? }
 *   DELETE /payments/:bookingId/:paymentId         remove one
 *   GET    /invoices?kind=gst|non_gst&from&to&q&page&limit
 *   POST   /invoices/:bookingId/bill-type          { gst: boolean } — GST bill or Non-GST bill
 *   GET    /audits?status&from&to&q&page&limit     POST /audits
 *   GET    /audits/:id   PATCH /audits/:id   DELETE /audits/:id
 *   GET    /employees?type=all|technician|staff&q&date
 *   POST   /staff   PATCH /staff/:id   DELETE /staff/:id
 *   PUT    /staff/:id/attendance  { date, status, inTime?, outTime?, note? }   DELETE ?date
 *   GET    /staff/:id/attendance?month=YYYY-MM
 *   GET    /technicians/:id/tracking               today's visits + last photo locations
 */
/** Office staff ID shown in the directory: S-001, S-002… (technicians are T-xxxx). */
export function staffCode(empNo: number): string {
  return `S-${String(empNo).padStart(3, '0')}`;
}

export const officeRouter = Router();

const adminOnly = [requireAuth, requireRole('admin')];

const AMOUNT_MAX = 10_000_000;
const RANGE_MAX_DAYS = 800;
const OPEN_STATUSES = ['pending', 'confirmed', 'in_progress', 'awaiting_verification'];
const PART_MODE_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', cheque: 'Cheque' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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

/** Trimmed single-line text, or undefined when empty. */
function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().replace(/\s+/g, ' ').slice(0, max);
  return t || undefined;
}

/** Multi-line text (keeps line breaks), or undefined when empty. */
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

/** `from` + `to` both or neither. */
function rangeOf(query: Record<string, unknown>): { from: string; to: string } | null {
  const r = parseDateRange(query, { maxDays: RANGE_MAX_DAYS });
  if ((r.from && !r.to) || (!r.from && r.to)) throw new AppError(400, 'Send both from and to');
  return r.from && r.to ? { from: r.from, to: r.to } : null;
}

/** Customers whose name or phone matches the search (for bill / invoice lists). */
async function customerIdsMatching(q: unknown): Promise<Types.ObjectId[] | null> {
  const rx = searchRegex(q);
  if (!rx) return null;
  const digits = phoneDigits(q);
  const users = await User.find({ $or: [{ name: rx }, { email: rx }, ...(digits ? [{ phone: new RegExp(digits) }] : [])] })
    .select('_id')
    .limit(500)
    .lean<{ _id: Types.ObjectId }[]>();
  return users.map((u) => u._id);
}

/** Invoice number shown on the bill: Business settings → Invoice prefix + the booking's last 8 characters. */
function invoiceNo(prefix: string, id: string): string {
  return `${prefix}${id.slice(-8).toUpperCase()}`;
}

/* ------------------------------------------------------------------ */
/* Bills: total, paid, outstanding                                     */
/* ------------------------------------------------------------------ */

/** Adds _billAt, _paid, _due and _state (pending | partial | paid) to completed bookings. */
export const BILL_FIELDS: PipelineStage[] = [
  {
    $addFields: {
      _billAt: { $ifNull: ['$workCompletedAt', '$updatedAt'] },
      _parts: { $sum: { $ifNull: ['$payments.amount', []] } },
      _hasParts: { $gt: [{ $size: { $ifNull: ['$payments', []] } }, 0] },
    },
  },
  {
    $addFields: {
      _paid: {
        $cond: ['$_hasParts', '$_parts', { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount.total', 0] }],
      },
    },
  },
  { $addFields: { _due: { $max: [0, { $subtract: ['$amount.total', '$_paid'] }] } } },
  {
    $addFields: {
      _state: {
        $cond: [
          { $or: [{ $lte: ['$_due', 0] }, { $eq: ['$paymentStatus', 'paid'] }] },
          'paid',
          { $cond: [{ $gt: ['$_paid', 0] }, 'partial', 'pending'] },
        ],
      },
    },
  },
];

type BillRow = {
  _id: Types.ObjectId;
  customerId: Types.ObjectId;
  serviceId: Types.ObjectId;
  amount: { base: number; gst: number; coupon: number; total: number; gstPercent?: number; adjustments?: number };
  paymentMethod?: string;
  paymentStatus?: string;
  payments?: IBooking['payments'];
  address?: { line?: string; city?: string } | string;
  _billAt: Date;
  _paid: number;
  _due: number;
  _state: 'pending' | 'partial' | 'paid';
};

async function billRowsJson(rows: BillRow[], prefix: string) {
  const [customers, services] = await Promise.all([
    User.find({ _id: { $in: rows.map((r) => r.customerId) } })
      .select('name phone email city')
      .lean<{ _id: Types.ObjectId; name?: string; phone?: string; email?: string; city?: string }[]>(),
    Service.find({ _id: { $in: rows.map((r) => r.serviceId) } })
      .select('name')
      .lean<{ _id: Types.ObjectId; name?: string }[]>(),
  ]);
  const customerById = new Map(customers.map((c) => [String(c._id), c]));
  const serviceById = new Map(services.map((s) => [String(s._id), s.name ?? 'Service']));
  const today = localDateKey();
  return rows.map((r) => {
    const id = String(r._id);
    const c = customerById.get(String(r.customerId));
    const billDate = localDateKey(new Date(r._billAt));
    const daysOld = Math.max(0, Math.round((startOfBusinessDay(today).getTime() - startOfBusinessDay(billDate).getTime()) / 86_400_000));
    return {
      id,
      ref: bookingRefOf(id),
      invoiceNumber: invoiceNo(prefix, id),
      billDate,
      daysOld,
      customer: { id: String(r.customerId), name: c?.name ?? 'Customer', phone: c?.phone, email: c?.email, city: c?.city },
      serviceName: serviceById.get(String(r.serviceId)) ?? 'Service',
      taxable: Math.max(0, (r.amount?.total ?? 0) - (r.amount?.gst ?? 0)),
      gst: r.amount?.gst ?? 0,
      gstPercent: r.amount?.gstPercent ?? ((r.amount?.gst ?? 0) > 0 ? 18 : 0),
      total: r.amount?.total ?? 0,
      paid: Math.round(r._paid),
      due: Math.round(r._due),
      state: r._state,
      payments: (r.payments ?? []).map((p) => ({
        id: String(p._id),
        amount: p.amount,
        mode: p.mode,
        modeLabel: PART_MODE_LABELS[p.mode] ?? p.mode,
        date: p.date,
        ref: p.ref || undefined,
        note: p.note || undefined,
        byName: p.byName || 'Admin',
      })),
    };
  });
}

officeRouter.get(
  '/outstanding',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const view = query.view === 'range' ? 'range' : 'due';
    const range = view === 'range' ? rangeOf(query) : null;
    if (view === 'range' && !range) throw new AppError(400, 'Pick the dates');
    const status = typeof query.status === 'string' && ['all', 'pending', 'partial', 'paid'].includes(query.status) ? query.status : view === 'due' ? 'due' : 'all';
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });

    const match: Record<string, unknown> = { status: 'completed', paymentStatus: { $ne: 'refunded' } };
    const customerIds = await customerIdsMatching(query.q);
    if (customerIds) match.customerId = { $in: customerIds };
    const after: Record<string, unknown> = {};
    if (range) {
      const { start, end } = businessDayRange(range.from, range.to);
      after._billAt = { $gte: start, $lt: end };
    }
    const stateFilter =
      status === 'due' ? { _state: { $in: ['pending', 'partial'] } } : status === 'all' ? {} : { _state: status };
    const sort: Record<string, 1 | -1> = view === 'due' ? { _billAt: 1, _id: 1 } : { _billAt: -1, _id: -1 };

    const [facet] = await Booking.aggregate<{
      items: BillRow[];
      total: { n: number }[];
      sums: { _id: string; count: number; total: number; paid: number; due: number }[];
    }>([
      { $match: match },
      ...BILL_FIELDS,
      ...(Object.keys(after).length ? [{ $match: after }] : []),
      {
        $facet: {
          items: [{ $match: stateFilter }, { $sort: sort }, { $skip: paging.skip }, { $limit: paging.limit }],
          total: [{ $match: stateFilter }, { $count: 'n' }],
          sums: [
            {
              $group: {
                _id: '$_state',
                count: { $sum: 1 },
                total: { $sum: '$amount.total' },
                paid: { $sum: '$_paid' },
                due: { $sum: '$_due' },
              },
            },
          ],
        },
      },
    ]);

    const settings = await getBusinessSettings();
    const sum = (k: string) => facet?.sums.find((s) => s._id === k);
    const pick = (keys: string[]) =>
      keys.reduce(
        (acc, k) => {
          const s = sum(k);
          acc.count += s?.count ?? 0;
          acc.total += s?.total ?? 0;
          acc.paid += s?.paid ?? 0;
          acc.due += s?.due ?? 0;
          return acc;
        },
        { count: 0, total: 0, paid: 0, due: 0 },
      );
    const shownKeys = status === 'due' ? ['pending', 'partial'] : status === 'all' ? ['pending', 'partial', 'paid'] : [status];
    const shown = pick(shownKeys);
    const total = facet?.total[0]?.n ?? 0;

    res.json({
      view,
      range,
      bills: await billRowsJson(facet?.items ?? [], settings.invoice.prefix),
      totals: {
        bills: shown.count,
        total: Math.round(shown.total),
        paid: Math.round(shown.paid),
        due: Math.round(shown.due),
        counts: {
          due: (sum('pending')?.count ?? 0) + (sum('partial')?.count ?? 0),
          all: pick(['pending', 'partial', 'paid']).count,
          pending: sum('pending')?.count ?? 0,
          partial: sum('partial')?.count ?? 0,
          paid: sum('paid')?.count ?? 0,
        },
      },
      ...pageMeta(total, paging),
    });
  }),
);

/** Puts paymentStatus / paidAt / paidVia in step with the part payments. */
async function syncPaymentState(bookingId: Types.ObjectId): Promise<void> {
  const b = await Booking.findById(bookingId).select('payments amount paymentStatus paidAt paidVia paymentRef');
  if (!b) return;
  const parts = b.payments ?? [];
  const paid = parts.reduce((s, p) => s + (p.amount ?? 0), 0);
  const total = b.amount?.total ?? 0;
  if (parts.length && paid >= total && total > 0) {
    const last = [...parts].sort((x, y) => (x.date === y.date ? x.at.getTime() - y.at.getTime() : x.date < y.date ? -1 : 1)).pop()!;
    const at = last.date === localDateKey() ? new Date() : new Date(startOfBusinessDay(last.date).getTime() + 12 * 3_600_000);
    await Booking.updateOne(
      { _id: b._id },
      {
        $set: {
          paymentStatus: 'paid',
          paidAt: at,
          paidVia: last.mode === 'cash' ? 'cash' : 'upi_card',
          ...(last.ref ? { paymentRef: last.ref } : {}),
        },
        $unset: { refundedAt: 1 },
      },
    );
  } else if (b.paymentStatus === 'paid') {
    await Booking.updateOne({ _id: b._id }, { $set: { paymentStatus: 'unpaid' }, $unset: { paidAt: 1, paidVia: 1, paymentRef: 1 } });
  }
}

async function billRowOf(bookingId: Types.ObjectId) {
  const rows = await Booking.aggregate<BillRow>([{ $match: { _id: bookingId } }, ...BILL_FIELDS]);
  const settings = await getBusinessSettings();
  const [row] = await billRowsJson(rows, settings.invoice.prefix);
  return row;
}

officeRouter.post(
  '/payments/:bookingId',
  ...adminOnly,
  body('amount').isFloat({ min: 1, max: AMOUNT_MAX }).withMessage('Enter the amount received'),
  body('mode').isIn([...PART_PAYMENT_MODES]).withMessage('Pick how the customer paid'),
  body('date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Pick the date the money came'),
  body('ref').optional({ values: 'null' }).isString().isLength({ max: 120 }).withMessage('Keep the reference under 120 characters'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 300 }).withMessage('Keep the note under 300 characters'),
  (req, res, next) => runValidation(req, res, next),
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.bookingId, 'booking');
    if (!id) throw new AppError(400, 'Booking not found');
    const booking = await Booking.findById(id).select('status amount payments paymentStatus customerId');
    if (!booking) throw new AppError(404, 'Booking not found');
    if (booking.status === 'cancelled') throw new AppError(400, 'This booking is cancelled — nothing to collect.');
    if (booking.paymentStatus === 'refunded') throw new AppError(400, 'This booking was refunded.');
    const parts = booking.payments ?? [];
    if (!parts.length && booking.paymentStatus === 'paid') throw new AppError(400, 'This bill is already fully paid.');
    const total = booking.amount?.total ?? 0;
    const paid = parts.reduce((s, p) => s + (p.amount ?? 0), 0);
    const due = Math.max(0, Math.round(total - paid));
    const amount = Math.round(Number(request.body.amount));
    if (due <= 0) throw new AppError(400, 'This bill is already fully paid.');
    if (amount > due) throw new AppError(400, `Only ${rupee(due)} is due on this bill.`);
    const date = request.body.date as string;
    const today = localDateKey();
    if (date > today) throw new AppError(400, 'The payment date can’t be in the future.');
    if (date < addDays(today, -730)) throw new AppError(400, 'Pick a date in the last 2 years.');

    const mode = request.body.mode as string;
    const ref = text(request.body.ref, 120);
    await Booking.updateOne(
      { _id: booking._id },
      {
        $push: {
          payments: {
            amount,
            mode,
            date,
            ...(ref ? { ref } : {}),
            ...(text(request.body.note, 300) ? { note: text(request.body.note, 300) } : {}),
            by: new Types.ObjectId(request.user!.id),
            byName: await adminName(request.user!.id),
            at: new Date(),
          },
        },
      },
    );
    await syncPaymentState(booking._id as Types.ObjectId);
    const row = await billRowOf(booking._id as Types.ObjectId);
    noteActivity(res, {
      summary: `Recorded ${rupee(amount)} (${PART_MODE_LABELS[mode] ?? mode}) on booking ${bookingRefOf(String(booking._id))}${row && row.due > 0 ? ` — ${rupee(row.due)} still due` : ' — fully paid'}`,
      targetId: String(booking._id),
      targetType: 'booking',
    });
    res.status(201).json({ bill: row });
  }),
);

officeRouter.delete(
  '/payments/:bookingId/:paymentId',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.bookingId, 'booking');
    const paymentId = optionalObjectId(request.params.paymentId, 'payment');
    if (!id || !paymentId) throw new AppError(400, 'Payment not found');
    const booking = await Booking.findById(id).select('payments');
    const part = booking?.payments?.find((p) => String(p._id) === String(paymentId));
    if (!booking || !part) throw new AppError(404, 'Payment not found');
    await Booking.updateOne({ _id: booking._id }, { $pull: { payments: { _id: paymentId } } });
    await syncPaymentState(booking._id as Types.ObjectId);
    noteActivity(res, {
      summary: `Removed payment ${rupee(part.amount)} (${PART_MODE_LABELS[part.mode] ?? part.mode}, ${dayLabel(part.date)}) from booking ${bookingRefOf(String(booking._id))}`,
      targetId: String(booking._id),
      targetType: 'booking',
    });
    res.json({ bill: await billRowOf(booking._id as Types.ObjectId) });
  }),
);

/* ------------------------------------------------------------------ */
/* Invoices: GST and Non-GST                                           */
/* ------------------------------------------------------------------ */

officeRouter.get(
  '/invoices',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const kind = query.kind === 'non_gst' ? 'non_gst' : 'gst';
    const range = rangeOf(query);
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const match: Record<string, unknown> = { status: 'completed' };
    const customerIds = await customerIdsMatching(query.q);
    if (customerIds) match.customerId = { $in: customerIds };
    const after: Record<string, unknown> = {};
    if (range) {
      const { start, end } = businessDayRange(range.from, range.to);
      after._billAt = { $gte: start, $lt: end };
    }
    const kindMatch = kind === 'gst' ? { 'amount.gst': { $gt: 0 } } : { 'amount.gst': { $not: { $gt: 0 } } };

    const [facet] = await Booking.aggregate<{
      items: BillRow[];
      total: { n: number }[];
      kinds: { _id: boolean; count: number; taxable: number; gst: number; total: number }[];
    }>([
      { $match: match },
      ...BILL_FIELDS,
      ...(Object.keys(after).length ? [{ $match: after }] : []),
      {
        $facet: {
          items: [{ $match: kindMatch }, { $sort: { _billAt: -1, _id: -1 } }, { $skip: paging.skip }, { $limit: paging.limit }],
          total: [{ $match: kindMatch }, { $count: 'n' }],
          kinds: [
            {
              $group: {
                _id: { $gt: ['$amount.gst', 0] },
                count: { $sum: 1 },
                taxable: { $sum: { $subtract: ['$amount.total', { $ifNull: ['$amount.gst', 0] }] } },
                gst: { $sum: { $ifNull: ['$amount.gst', 0] } },
                total: { $sum: '$amount.total' },
              },
            },
          ],
        },
      },
    ]);
    const settings = await getBusinessSettings();
    const k = (isGst: boolean) => facet?.kinds.find((r) => r._id === isGst);
    const mine = k(kind === 'gst');
    res.json({
      kind,
      range,
      invoices: await billRowsJson(facet?.items ?? [], settings.invoice.prefix),
      totals: {
        count: mine?.count ?? 0,
        taxable: Math.round(mine?.taxable ?? 0),
        gst: Math.round(mine?.gst ?? 0),
        total: Math.round(mine?.total ?? 0),
        counts: { gst: k(true)?.count ?? 0, non_gst: k(false)?.count ?? 0 },
      },
      seller: { legalName: settings.invoice.legalName, gstin: settings.invoice.gstin, gstPercent: settings.tax.gstPercent },
      ...pageMeta(facet?.total[0]?.n ?? 0, paging),
    });
  }),
);

officeRouter.post(
  '/invoices/:bookingId/bill-type',
  ...adminOnly,
  body('gst').isBoolean().withMessage('Pick GST bill or Non-GST bill'),
  (req, res, next) => runValidation(req, res, next),
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.bookingId, 'booking');
    if (!id) throw new AppError(400, 'Booking not found');
    const booking = await Booking.findById(id).select('status amount payments paymentStatus');
    if (!booking) throw new AppError(404, 'Booking not found');
    if (booking.status === 'cancelled') throw new AppError(400, 'This booking is cancelled.');
    if ((booking.payments ?? []).length || booking.paymentStatus === 'paid' || booking.paymentStatus === 'refunded') {
      throw new AppError(400, 'Money is already recorded on this bill — remove the payments first, then change the bill type.');
    }
    const wantGst = request.body.gst === true || request.body.gst === 'true';
    const isGst = (booking.amount?.gst ?? 0) > 0;
    if (wantGst === isGst) throw new AppError(400, wantGst ? 'This is already a GST bill.' : 'This is already a Non-GST bill.');
    const settings = await getBusinessSettings();
    const before = booking.amount?.total ?? 0;
    const next = priceBooking({
      base: booking.amount?.base ?? 0,
      coupon: booking.amount?.coupon ?? 0,
      adjustments: booking.amount?.adjustments ?? 0,
      gstPercent: wantGst ? settings.tax.gstPercent : 0,
    });
    const byName = await adminName(request.user!.id);
    const change = wantGst ? `Bill type: Non-GST → GST bill (${settings.tax.gstPercent}%)` : 'Bill type: GST → Non-GST bill (no GST)';
    await Booking.updateOne(
      { _id: booking._id },
      {
        $set: { amount: next },
        $push: {
          orderHistory: {
            $each: [{ at: new Date(), by: new Types.ObjectId(request.user!.id), byName, totalBefore: before, totalAfter: next.total, changes: [change] }],
            $slice: -50,
          },
        },
      },
    );
    noteActivity(res, {
      summary: `${change} on booking ${bookingRefOf(String(booking._id))}: ${rupee(before)} → ${rupee(next.total)}`,
      targetId: String(booking._id),
      targetType: 'booking',
    });
    res.json({ invoice: await billRowOf(booking._id as Types.ObjectId) });
  }),
);

/* ------------------------------------------------------------------ */
/* Services hub                                                        */
/* ------------------------------------------------------------------ */

officeRouter.get(
  '/desk',
  ...adminOnly,
  asyncHandler(async (_request, res) => {
    const today = localDateKey();
    const { start, end } = businessDayRange(today, today);
    const [open, unassigned, todayVisits, closed, closedToday, auditRows, dueRows] = await Promise.all([
      Booking.countDocuments({ status: { $in: OPEN_STATUSES } }),
      // Waiting for a technician: not started and nobody assigned (pending or confirmed).
      Booking.countDocuments({ status: { $in: ['pending', 'confirmed'] }, technicianId: null }),
      Booking.countDocuments({ status: { $in: OPEN_STATUSES }, 'schedule.date': today }),
      Booking.countDocuments({ status: 'completed' }),
      Booking.countDocuments({ status: 'completed', workCompletedAt: { $gte: start, $lt: end } }),
      AuditReport.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Booking.aggregate<{ _id: null; count: number; due: number }>([
        { $match: { status: 'completed', paymentStatus: { $nin: ['paid', 'refunded'] } } },
        ...BILL_FIELDS,
        { $match: { _due: { $gt: 0 } } },
        { $group: { _id: null, count: { $sum: 1 }, due: { $sum: '$_due' } } },
      ]),
    ]);
    const audit = (s: string) => auditRows.find((r) => r._id === s)?.count ?? 0;
    res.json({
      manage: { open, unassigned, today: todayVisits },
      closed: { total: closed, today: closedToday },
      audits: { total: audit('draft') + audit('submitted'), draft: audit('draft'), submitted: audit('submitted') },
      outstanding: { count: dueRows[0]?.count ?? 0, due: Math.round(dueRows[0]?.due ?? 0) },
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Audit reports                                                       */
/* ------------------------------------------------------------------ */

function auditCode(n: number): string {
  return `AR-${String(n).padStart(4, '0')}`;
}

function auditJson(a: IAuditReport, full = true) {
  const entries = a.entries ?? [];
  const level = (l: string) => entries.filter((e) => e.activity === l).length;
  return {
    id: String(a._id),
    reportNo: a.reportNo,
    code: auditCode(a.reportNo),
    date: a.date,
    serviceName: a.serviceName,
    bookingId: a.bookingId ? String(a.bookingId) : undefined,
    bookingRef: a.bookingId ? bookingRefOf(String(a.bookingId)) : undefined,
    technicianId: a.technicianId ? String(a.technicianId) : undefined,
    technicianName: a.technicianName,
    customerId: a.customerId ? String(a.customerId) : undefined,
    clientName: a.clientName,
    clientPhone: a.clientPhone,
    siteName: a.siteName,
    siteAddress: a.siteAddress,
    summary: a.summary,
    nextVisit: a.nextVisit,
    status: a.status,
    submittedAt: iso(a.submittedAt),
    createdBy: { id: String(a.createdBy), name: a.createdByName || 'Admin' },
    createdAt: iso(a.createdAt),
    updatedAt: iso(a.updatedAt),
    stats: { areas: entries.length, high: level('high'), medium: level('medium'), low: level('low'), nil: level('nil'), photos: entries.reduce((s, e) => s + (e.photos?.length ?? 0), 0) },
    ...(full
      ? {
          entries: entries.map((e) => ({
            id: String(e._id),
            area: e.area,
            pest: e.pest,
            activity: e.activity,
            observation: e.observation,
            treatment: e.treatment,
            recommendation: e.recommendation,
            photos: e.photos ?? [],
          })),
        }
      : {}),
  };
}

officeRouter.get(
  '/audits',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const status = typeof query.status === 'string' && (AUDIT_STATUSES as readonly string[]).includes(query.status) ? query.status : 'all';
    const base: Record<string, unknown> = {};
    const range = rangeOf(query);
    if (range) base.date = { $gte: range.from, $lte: range.to };
    const rx = searchRegex(query.q);
    if (rx) {
      const n = Number(String(query.q).replace(/\D/g, ''));
      base.$or = [
        { clientName: rx },
        { siteName: rx },
        { siteAddress: rx },
        { technicianName: rx },
        { serviceName: rx },
        { clientPhone: rx },
        ...(Number.isInteger(n) && n > 0 ? [{ reportNo: n }] : []),
      ];
    }
    const technicianId = optionalObjectId(query.technicianId, 'technicianId');
    if (technicianId) base.technicianId = technicianId;
    const filter = status === 'all' ? base : { ...base, status };
    const paging = parsePaging(query, { defaultLimit: 25, maxLimit: 100 });
    const [items, total, draft, submitted] = await Promise.all([
      AuditReport.find(filter).sort({ date: -1, reportNo: -1 }).skip(paging.skip).limit(paging.limit),
      AuditReport.countDocuments(filter),
      AuditReport.countDocuments({ ...base, status: 'draft' }),
      AuditReport.countDocuments({ ...base, status: 'submitted' }),
    ]);
    res.json({
      audits: items.map((a) => auditJson(a, false)),
      counts: { all: draft + submitted, draft, submitted },
      ...pageMeta(total, paging),
    });
  }),
);

async function businessCard() {
  const [appDoc, settings] = await Promise.all([AppContent.findOne({ key: 'app' }), getBusinessSettings()]);
  const branding = appDoc?.appConfig?.branding ?? DEFAULT_APP_CONFIG.branding;
  const support = appDoc?.appConfig?.support ?? DEFAULT_APP_CONFIG.support;
  return {
    name: branding.name || 'Mr Antidot',
    tagline: branding.tagline || 'Trusted pest control & home services',
    legalName: settings.invoice.legalName || undefined,
    gstin: settings.invoice.gstin || undefined,
    address: settings.invoice.address || undefined,
    phone: support.phone || undefined,
    email: support.email || undefined,
  };
}

officeRouter.get(
  '/audits/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'report');
    const audit = id ? await AuditReport.findById(id) : null;
    if (!audit) throw new AppError(404, 'Audit report not found');
    res.json({ audit: auditJson(audit), business: await businessCard() });
  }),
);

type EntryInput = {
  area: string;
  pest?: string;
  activity: string;
  observation?: string;
  treatment?: string;
  recommendation?: string;
  photos: string[];
};

function entriesOf(v: unknown): EntryInput[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new AppError(400, 'Entries must be a list');
  if (v.length > 60) throw new AppError(400, 'Add at most 60 areas in one report');
  return v.map((raw, i) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const area = text(e.area, 80);
    if (!area) throw new AppError(400, `Entry ${i + 1}: write the area (e.g. Kitchen)`);
    const activity = typeof e.activity === 'string' && (AUDIT_ACTIVITY as readonly string[]).includes(e.activity) ? e.activity : 'nil';
    const photos = Array.isArray(e.photos)
      ? e.photos.filter((p): p is string => typeof p === 'string' && /^(\/uploads\/|https?:\/\/)/.test(p)).slice(0, 6)
      : [];
    return {
      area,
      pest: text(e.pest, 80),
      activity,
      observation: longText(e.observation, 500),
      treatment: longText(e.treatment, 300),
      recommendation: longText(e.recommendation, 500),
      photos,
    };
  });
}

async function applyAudit(target: IAuditReport | Record<string, unknown>, b: Record<string, unknown>, partial: boolean) {
  const t = target as Record<string, unknown>;
  const unset: Record<string, 1> = {};
  const setOpt = (key: string, value: unknown) => {
    if (value === undefined) {
      if (partial) unset[key] = 1;
      else delete t[key];
    } else t[key] = value;
  };
  if (!partial || b.date !== undefined) {
    const date = dayKey(b.date, 'visit date');
    if (!date) throw new AppError(400, 'Pick the visit date');
    if (date > addDays(localDateKey(), 1)) throw new AppError(400, 'The visit date can’t be in the future.');
    t.date = date;
  }
  if (!partial || b.technicianName !== undefined || b.technicianId !== undefined) {
    const techId = optionalObjectId(b.technicianId, 'technician');
    let name = text(b.technicianName, 80);
    if (techId) {
      const tech = await User.findOne({ _id: techId, role: 'technician' }).select('name').lean<{ name?: string }>();
      if (!tech) throw new AppError(404, 'Technician not found');
      t.technicianId = techId;
      name = name || tech.name;
    } else setOpt('technicianId', undefined);
    if (!name) throw new AppError(400, 'Write the technician name');
    t.technicianName = name;
  }
  if (!partial || b.clientName !== undefined) {
    const v = text(b.clientName, 100);
    if (!v) throw new AppError(400, 'Write the client name');
    t.clientName = v;
  }
  if (!partial || b.siteName !== undefined) {
    const v = text(b.siteName, 100);
    if (!v) throw new AppError(400, 'Write the site name');
    t.siteName = v;
  }
  if (!partial || b.siteAddress !== undefined) {
    const v = longText(b.siteAddress, 400);
    if (!v) throw new AppError(400, 'Write the site address');
    t.siteAddress = v;
  }
  if (!partial || b.serviceName !== undefined) setOpt('serviceName', text(b.serviceName, 80));
  if (!partial || b.clientPhone !== undefined) setOpt('clientPhone', phoneOf(b.clientPhone));
  if (!partial || b.summary !== undefined) setOpt('summary', longText(b.summary, 1000));
  if (!partial || b.nextVisit !== undefined) setOpt('nextVisit', dayKey(b.nextVisit, 'next visit date'));
  if (!partial || b.customerId !== undefined) setOpt('customerId', optionalObjectId(b.customerId, 'customer'));
  if (!partial || b.bookingId !== undefined) {
    const bookingId = optionalObjectId(b.bookingId, 'booking');
    if (bookingId && !(await Booking.exists({ _id: bookingId }))) throw new AppError(404, 'Booking not found');
    setOpt('bookingId', bookingId);
  }
  if (!partial || b.entries !== undefined) t.entries = entriesOf(b.entries);
  if (b.status !== undefined) {
    if (!(AUDIT_STATUSES as readonly string[]).includes(String(b.status))) throw new AppError(400, 'Unknown status');
    if (b.status === 'submitted') {
      const entries = (t.entries as unknown[] | undefined) ?? [];
      if (!entries.length) throw new AppError(400, 'Add at least one area before submitting the report');
      if (t.status !== 'submitted') t.submittedAt = new Date();
    }
    t.status = b.status;
  }
  return unset;
}

officeRouter.post(
  '/audits',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const draft: Record<string, unknown> = { status: 'draft' };
    await applyAudit(draft, request.body as Record<string, unknown>, false);
    const last = await AuditReport.findOne().sort({ reportNo: -1 }).select('reportNo').lean<{ reportNo?: number }>();
    const audit = await AuditReport.create({
      ...draft,
      reportNo: (last?.reportNo ?? 0) + 1,
      createdBy: new Types.ObjectId(request.user!.id),
      createdByName: await adminName(request.user!.id),
    });
    noteActivity(res, {
      summary: `Created audit report ${auditCode(audit.reportNo)} — ${audit.clientName}, ${audit.siteName}`,
      targetId: String(audit._id),
      targetType: 'audit',
      targetLabel: auditCode(audit.reportNo),
    });
    res.status(201).json({ audit: auditJson(audit) });
  }),
);

officeRouter.patch(
  '/audits/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'report');
    const audit = id ? await AuditReport.findById(id) : null;
    if (!audit) throw new AppError(404, 'Audit report not found');
    const unset = await applyAudit(audit, request.body as Record<string, unknown>, true);
    for (const key of Object.keys(unset)) audit.set(key, undefined);
    await audit.save();
    noteActivity(res, {
      summary: `${request.body?.status === 'submitted' ? 'Submitted' : 'Updated'} audit report ${auditCode(audit.reportNo)} — ${audit.clientName}`,
      targetId: String(audit._id),
      targetType: 'audit',
      targetLabel: auditCode(audit.reportNo),
    });
    res.json({ audit: auditJson(audit) });
  }),
);

officeRouter.delete(
  '/audits/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'report');
    const audit = id ? await AuditReport.findByIdAndDelete(id) : null;
    if (!audit) throw new AppError(404, 'Audit report not found');
    noteActivity(res, {
      summary: `Deleted audit report ${auditCode(audit.reportNo)} — ${audit.clientName}`,
      targetId: String(audit._id),
      targetType: 'audit',
      targetLabel: auditCode(audit.reportNo),
    });
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Employee directory                                                  */
/* ------------------------------------------------------------------ */

type AttendanceView = {
  status: 'present' | 'absent' | 'half_day' | 'leave' | 'not_marked';
  inAt?: string;
  outAt?: string;
  inTime?: string;
  outTime?: string;
  note?: string;
};

function staffJson(s: IStaff, att: AttendanceView) {
  return {
    kind: 'staff' as const,
    id: String(s._id),
    code: staffCode(s.empNo),
    name: s.name,
    phone: s.phone,
    email: s.email,
    designation: s.designation,
    joinedOn: s.joinedOn,
    salary: s.salary,
    address: s.address,
    note: s.note,
    active: s.active,
    attendance: att,
  };
}

/** Latest photo-with-location per technician (taken when they finish a job step). */
async function lastLocations(techIds: Types.ObjectId[]) {
  if (!techIds.length) return new Map<string, { lat: number; lng: number; address: string; at?: string; bookingId: string; bookingRef: string }>();
  const rows = await Booking.aggregate<{
    _id: Types.ObjectId;
    bookingId: Types.ObjectId;
    geo: { lat: number; lng: number; address: string };
    at?: Date;
  }>([
    { $match: { technicianId: { $in: techIds }, 'steps.geo.lat': { $exists: true } } },
    { $unwind: '$steps' },
    { $match: { 'steps.geo.lat': { $exists: true } } },
    { $sort: { 'steps.capturedAt': -1 } },
    { $group: { _id: '$technicianId', bookingId: { $first: '$_id' }, geo: { $first: '$steps.geo' }, at: { $first: '$steps.capturedAt' } } },
  ]);
  return new Map(
    rows.map((r) => [
      String(r._id),
      { lat: r.geo.lat, lng: r.geo.lng, address: r.geo.address, at: iso(r.at), bookingId: String(r.bookingId), bookingRef: bookingRefOf(String(r.bookingId)) },
    ]),
  );
}

officeRouter.get(
  '/employees',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const query = request.query as Record<string, unknown>;
    const date = dayKey(query.date, 'date') ?? localDateKey();
    const type = query.type === 'technician' || query.type === 'staff' ? query.type : 'all';
    const rx = searchRegex(query.q);
    const digits = phoneDigits(query.q);
    const textMatch = rx ? { $or: [{ name: rx }, { email: rx }, ...(digits ? [{ phone: new RegExp(digits) }] : [])] } : {};

    const [techs, staff] = await Promise.all([
      User.find({ role: 'technician', ...textMatch })
        .select('name phone email city disabled available createdAt skills')
        .sort({ name: 1 })
        .lean<{ _id: Types.ObjectId; name: string; phone?: string; email?: string; city?: string; disabled?: boolean; available?: boolean; createdAt?: Date }[]>(),
      Staff.find(rx ? { $or: [{ name: rx }, { designation: rx }, { email: rx }, ...(digits ? [{ phone: new RegExp(digits) }] : [])] } : {}).sort({ active: -1, empNo: 1 }),
    ]);
    const techIds = techs.map((t) => t._id);
    const [techAtt, staffAtt, leaves, todayJobs, locations] = await Promise.all([
      TechnicianAttendance.find({ technicianId: { $in: techIds }, date })
        .select('technicianId status checkedInAt checkedOutAt note')
        .lean<{ technicianId: Types.ObjectId; status: string; checkedInAt?: Date; checkedOutAt?: Date; note?: string }[]>(),
      StaffAttendance.find({ staffId: { $in: staff.map((s) => s._id) }, date }),
      LeaveRequest.find({ technicianId: { $in: techIds }, status: 'approved', from: { $lte: date }, to: { $gte: date } })
        .select('technicianId')
        .lean<{ technicianId: Types.ObjectId }[]>(),
      Booking.aggregate<{ _id: Types.ObjectId; count: number; live: number }>([
        { $match: { technicianId: { $in: techIds }, 'schedule.date': date, status: { $ne: 'cancelled' } } },
        {
          $group: {
            _id: '$technicianId',
            count: { $sum: 1 },
            live: { $sum: { $cond: [{ $in: ['$status', ['in_progress', 'awaiting_verification']] }, 1, 0] } },
          },
        },
      ]),
      lastLocations(techIds),
    ]);
    const techAttBy = new Map(techAtt.map((a) => [String(a.technicianId), a]));
    const staffAttBy = new Map(staffAtt.map((a) => [String(a.staffId), a]));
    const onLeave = new Set(leaves.map((l) => String(l.technicianId)));
    const jobsBy = new Map(todayJobs.map((j) => [String(j._id), j]));

    const technicianRows = techs.map((t) => {
      const id = String(t._id);
      const a = techAttBy.get(id);
      const attendance: AttendanceView = a
        ? {
            status: a.status === 'present' ? 'present' : a.status === 'leave' ? 'leave' : 'absent',
            inAt: a.status === 'present' ? iso(a.checkedInAt) : undefined,
            outAt: iso(a.checkedOutAt),
            note: a.note,
          }
        : onLeave.has(id)
          ? { status: 'leave' }
          : { status: 'not_marked' };
      const jobs = jobsBy.get(id);
      return {
        kind: 'technician' as const,
        id,
        code: `T-${id.slice(-4).toUpperCase()}`,
        name: t.name,
        phone: t.phone,
        email: t.email,
        designation: 'Technician',
        city: t.city,
        joinedOn: t.createdAt ? localDateKey(new Date(t.createdAt)) : undefined,
        active: !t.disabled,
        onDuty: Boolean(t.available) && !t.disabled,
        attendance,
        todayJobs: jobs?.count ?? 0,
        liveJobs: jobs?.live ?? 0,
        lastLocation: locations.get(id),
      };
    });

    const staffRows = staff.map((s) => {
      const a = staffAttBy.get(String(s._id)) as IStaffAttendance | undefined;
      return staffJson(
        s,
        a ? { status: a.status, inTime: a.inTime, outTime: a.outTime, note: a.note } : { status: 'not_marked' },
      );
    });

    const everyone = [...technicianRows, ...staffRows];
    const activeOnes = everyone.filter((e) => e.active);
    const present = (e: { attendance: AttendanceView }) => e.attendance.status === 'present' || e.attendance.status === 'half_day';
    const rows = type === 'technician' ? technicianRows : type === 'staff' ? staffRows : everyone;
    res.json({
      date,
      employees: rows,
      counts: {
        all: everyone.length,
        technician: technicianRows.length,
        staff: staffRows.length,
        present: activeOnes.filter(present).length,
        absent: activeOnes.filter((e) => e.attendance.status === 'absent').length,
        leave: activeOnes.filter((e) => e.attendance.status === 'leave').length,
        notMarked: activeOnes.filter((e) => e.attendance.status === 'not_marked').length,
      },
      designations: [...new Set(['Technician', 'Administrator', 'Customer Care', 'Supervisor', 'Accountant', 'Helper', 'Driver', ...staff.map((s) => s.designation)])],
    });
  }),
);

function applyStaff(target: Record<string, unknown>, b: Record<string, unknown>, partial: boolean): Record<string, 1> {
  const unset: Record<string, 1> = {};
  const setOpt = (key: string, value: unknown) => {
    if (value === undefined) {
      if (partial) unset[key] = 1;
    } else target[key] = value;
  };
  if (!partial || b.name !== undefined) {
    const v = text(b.name, 80);
    if (!v || v.length < 2) throw new AppError(400, 'Write the employee’s name');
    target.name = v;
  }
  if (!partial || b.designation !== undefined) {
    const v = text(b.designation, 60);
    if (!v) throw new AppError(400, 'Write the designation (e.g. Customer Care)');
    target.designation = v;
  }
  if (!partial || b.phone !== undefined) setOpt('phone', phoneOf(b.phone));
  if (!partial || b.email !== undefined) {
    const v = text(b.email, 120);
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new AppError(400, 'Enter a valid email');
    setOpt('email', v?.toLowerCase());
  }
  if (!partial || b.joinedOn !== undefined) setOpt('joinedOn', dayKey(b.joinedOn, 'joining date'));
  if (!partial || b.salary !== undefined) {
    if (b.salary === null || b.salary === '' || b.salary === undefined) setOpt('salary', undefined);
    else {
      const n = Math.round(Number(b.salary));
      if (!Number.isFinite(n) || n < 0 || n > AMOUNT_MAX) throw new AppError(400, 'Enter the monthly salary in ₹');
      target.salary = n;
    }
  }
  if (!partial || b.address !== undefined) setOpt('address', longText(b.address, 300));
  if (!partial || b.note !== undefined) setOpt('note', longText(b.note, 500));
  if (b.active !== undefined) target.active = b.active === true || b.active === 'true';
  return unset;
}

officeRouter.post(
  '/staff',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const doc: Record<string, unknown> = { active: true };
    applyStaff(doc, request.body as Record<string, unknown>, false);
    const last = await Staff.findOne().sort({ empNo: -1 }).select('empNo').lean<{ empNo?: number }>();
    const staff = await Staff.create({ ...doc, empNo: (last?.empNo ?? 0) + 1, createdBy: new Types.ObjectId(request.user!.id) });
    noteActivity(res, {
      summary: `Added employee ${staff.name} (${staff.designation})`,
      targetId: String(staff._id),
      targetType: 'staff',
      targetLabel: staff.name,
    });
    res.status(201).json({ employee: staffJson(staff, { status: 'not_marked' }) });
  }),
);

officeRouter.patch(
  '/staff/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'employee');
    const staff = id ? await Staff.findById(id) : null;
    if (!staff) throw new AppError(404, 'Employee not found');
    const set: Record<string, unknown> = {};
    const unset = applyStaff(set, request.body as Record<string, unknown>, true);
    await Staff.updateOne({ _id: staff._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
    const fresh = (await Staff.findById(staff._id))!;
    noteActivity(res, { summary: `Updated employee ${fresh.name}`, targetId: String(fresh._id), targetType: 'staff', targetLabel: fresh.name });
    res.json({ employee: staffJson(fresh, { status: 'not_marked' }) });
  }),
);

officeRouter.delete(
  '/staff/:id',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'employee');
    const staff = id ? await Staff.findByIdAndDelete(id) : null;
    if (!staff) throw new AppError(404, 'Employee not found');
    await StaffAttendance.deleteMany({ staffId: staff._id });
    noteActivity(res, { summary: `Removed employee ${staff.name}`, targetId: String(staff._id), targetType: 'staff', targetLabel: staff.name });
    res.json({ ok: true });
  }),
);

const ATT_LABELS: Record<string, string> = { present: 'Present', absent: 'Absent', half_day: 'Half day', leave: 'Leave' };

officeRouter.put(
  '/staff/:id/attendance',
  ...adminOnly,
  body('date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Pick the day'),
  body('status').isIn([...STAFF_ATTENDANCE]).withMessage('Pick present, absent, half day or leave'),
  body('inTime').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Time like 09:30'),
  body('outTime').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Time like 18:30'),
  (req, res, next) => runValidation(req, res, next),
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'employee');
    const staff = id ? await Staff.findById(id) : null;
    if (!staff) throw new AppError(404, 'Employee not found');
    const date = request.body.date as string;
    if (date > localDateKey()) throw new AppError(400, 'Attendance can’t be marked for a future day.');
    const status = request.body.status as string;
    const inTime = text(request.body.inTime, 5);
    const outTime = text(request.body.outTime, 5);
    const note = text(request.body.note, 200);
    const att = await StaffAttendance.findOneAndUpdate(
      { staffId: staff._id, date },
      {
        $set: { status, markedBy: new Types.ObjectId(request.user!.id), ...(inTime ? { inTime } : {}), ...(outTime ? { outTime } : {}), ...(note ? { note } : {}) },
        $unset: { ...(inTime ? {} : { inTime: 1 }), ...(outTime ? {} : { outTime: 1 }), ...(note ? {} : { note: 1 }) },
      },
      { upsert: true, new: true },
    );
    noteActivity(res, {
      summary: `Marked ${staff.name} ${ATT_LABELS[status] ?? status} on ${dayLabel(date)}`,
      targetId: String(staff._id),
      targetType: 'staff',
      targetLabel: staff.name,
    });
    res.json({ employee: staffJson(staff, { status: att!.status, inTime: att!.inTime, outTime: att!.outTime, note: att!.note }) });
  }),
);

officeRouter.delete(
  '/staff/:id/attendance',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'employee');
    const staff = id ? await Staff.findById(id) : null;
    if (!staff) throw new AppError(404, 'Employee not found');
    const date = dayKey((request.query as Record<string, unknown>).date, 'day');
    if (!date) throw new AppError(400, 'Pick the day');
    await StaffAttendance.deleteOne({ staffId: staff._id, date });
    noteActivity(res, { summary: `Cleared ${staff.name}’s attendance for ${dayLabel(date)}`, targetId: String(staff._id), targetType: 'staff', targetLabel: staff.name });
    res.json({ employee: staffJson(staff, { status: 'not_marked' }) });
  }),
);

officeRouter.get(
  '/staff/:id/attendance',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'employee');
    const staff = id ? await Staff.findById(id) : null;
    if (!staff) throw new AppError(404, 'Employee not found');
    const raw = (request.query as Record<string, unknown>).month;
    const month = typeof raw === 'string' && /^\d{4}-\d{2}$/.test(raw) ? raw : localDateKey().slice(0, 7);
    const rows = await StaffAttendance.find({ staffId: staff._id, date: { $gte: `${month}-01`, $lte: `${month}-31` } }).sort({ date: 1 });
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    res.json({
      employee: staffJson(staff, { status: 'not_marked' }),
      month,
      days: rows.map((r) => ({ date: r.date, status: r.status, inTime: r.inTime, outTime: r.outTime, note: r.note })),
      counts: { present: count('present'), absent: count('absent'), half_day: count('half_day'), leave: count('leave') },
    });
  }),
);

officeRouter.get(
  '/technicians/:id/tracking',
  ...adminOnly,
  asyncHandler(async (request, res) => {
    const id = optionalObjectId(request.params.id, 'technician');
    const tech = id ? await User.findOne({ _id: id, role: 'technician' }).select('name phone available') : null;
    if (!tech) throw new AppError(404, 'Technician not found');
    const today = localDateKey();
    const [jobs, points, attendance] = await Promise.all([
      Booking.find({ technicianId: tech._id, 'schedule.date': today, status: { $ne: 'cancelled' } })
        .populate('serviceId', 'name')
        .populate('customerId', 'name phone')
        .sort({ 'schedule.time': 1, createdAt: 1 })
        .lean(),
      Booking.aggregate<{ bookingId: Types.ObjectId; step: string; geo: { lat: number; lng: number; address: string }; at?: Date }>([
        { $match: { technicianId: tech._id, 'steps.geo.lat': { $exists: true } } },
        { $unwind: '$steps' },
        { $match: { 'steps.geo.lat': { $exists: true } } },
        { $sort: { 'steps.capturedAt': -1 } },
        { $limit: 10 },
        { $project: { bookingId: '$_id', step: '$steps.title', geo: '$steps.geo', at: '$steps.capturedAt' } },
      ]),
      TechnicianAttendance.findOne({ technicianId: tech._id, date: today }).lean<{ status: string; checkedInAt?: Date; checkedOutAt?: Date }>(),
    ]);
    type JobLean = {
      _id: Types.ObjectId;
      status: string;
      schedule?: { date?: string; slot?: string; time?: string };
      address?: unknown;
      serviceId?: { name?: string };
      customerId?: { name?: string; phone?: string };
      workStartedAt?: Date;
      workCompletedAt?: Date;
    };
    const addressText = (a: unknown): string => {
      if (!a) return '';
      if (typeof a === 'string') return a;
      const o = a as Record<string, unknown>;
      return [o.house, o.line, o.street, o.area, o.landmark, o.city, o.pincode].filter((x) => typeof x === 'string' && x).join(', ');
    };
    res.json({
      technician: { id: String(tech._id), name: tech.name, phone: tech.phone, onDuty: Boolean(tech.available) },
      today,
      attendance: attendance
        ? { status: attendance.status, inAt: iso(attendance.checkedInAt), outAt: iso(attendance.checkedOutAt) }
        : { status: 'not_marked' },
      jobs: (jobs as unknown as JobLean[]).map((j) => ({
        id: String(j._id),
        ref: bookingRefOf(String(j._id)),
        status: j.status,
        slot: j.schedule?.slot,
        time: j.schedule?.time,
        serviceName: j.serviceId?.name ?? 'Service',
        customerName: j.customerId?.name ?? 'Customer',
        customerPhone: j.customerId?.phone,
        address: addressText(j.address),
        startedAt: iso(j.workStartedAt),
        completedAt: iso(j.workCompletedAt),
      })),
      points: points.map((p) => ({
        bookingId: String(p.bookingId),
        bookingRef: bookingRefOf(String(p.bookingId)),
        step: p.step,
        lat: p.geo.lat,
        lng: p.geo.lng,
        address: p.geo.address,
        at: iso(p.at),
      })),
    });
  }),
);
