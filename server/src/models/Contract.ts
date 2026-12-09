import mongoose, { Document, Schema, Types } from 'mongoose';
import { PART_PAYMENT_MODES, type PartPaymentMode } from './Booking';

/** How often the technician visits during the contract. */
export const CONTRACT_FREQUENCIES = ['one_time', 'monthly', 'bi_monthly', 'quarterly', 'four_monthly', 'half_yearly', 'yearly'] as const;
export type ContractFrequency = (typeof CONTRACT_FREQUENCIES)[number];
/** Months between visits (one_time = a single visit on the start day). */
export const FREQUENCY_MONTHS: Record<ContractFrequency, number> = {
  one_time: 0,
  monthly: 1,
  bi_monthly: 2,
  quarterly: 3,
  four_monthly: 4,
  half_yearly: 6,
  yearly: 12,
};

export interface IContractVisit {
  _id: Types.ObjectId;
  /** Planned day (YYYY-MM-DD). */
  date: string;
  done: boolean;
  doneOn?: string;
  technicianName?: string;
  note?: string;
}

export interface IContractPayment {
  _id: Types.ObjectId;
  amount: number;
  mode: PartPaymentMode;
  date: string;
  ref?: string;
  note?: string;
  by?: Types.ObjectId;
  byName?: string;
  at: Date;
}

/** Annual maintenance contract (AMC) with a client — dates, charges, visits and payments. */
export interface IContract extends Document {
  /** 1, 2, 3… shown as the contract ID. */
  contractNo: number;
  customerId?: Types.ObjectId;
  clientName: string;
  clientPhone?: string;
  clientEmail?: string;
  address?: string;
  city?: string;
  serviceName: string;
  /** Contract value in ₹ (what the client pays for the whole period). */
  charges: number;
  fromDate: string;
  toDate: string;
  frequency: ContractFrequency;
  visits: IContractVisit[];
  technicianId?: Types.ObjectId;
  technicianName?: string;
  payments: IContractPayment[];
  note?: string;
  cancelled: boolean;
  cancelledAt?: Date;
  renewedFromId?: Types.ObjectId;
  renewedToId?: Types.ObjectId;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const visitSchema = new Schema<IContractVisit>({
  date: { type: String, required: true },
  done: { type: Boolean, default: false },
  doneOn: { type: String },
  technicianName: { type: String, trim: true, maxlength: 80 },
  note: { type: String, trim: true, maxlength: 300 },
});

const paymentSchema = new Schema<IContractPayment>({
  amount: { type: Number, required: true, min: 1 },
  mode: { type: String, enum: [...PART_PAYMENT_MODES], required: true },
  date: { type: String, required: true },
  ref: { type: String, trim: true, maxlength: 120 },
  note: { type: String, trim: true, maxlength: 300 },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  byName: { type: String, trim: true },
  at: { type: Date, required: true },
});

const contractSchema = new Schema<IContract>(
  {
    contractNo: { type: Number, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    clientName: { type: String, required: true, trim: true, maxlength: 120 },
    clientPhone: { type: String, trim: true, maxlength: 20 },
    clientEmail: { type: String, trim: true, lowercase: true, maxlength: 120 },
    address: { type: String, trim: true, maxlength: 400 },
    city: { type: String, trim: true, maxlength: 60 },
    serviceName: { type: String, required: true, trim: true, maxlength: 100 },
    charges: { type: Number, required: true, min: 0 },
    fromDate: { type: String, required: true, index: true },
    toDate: { type: String, required: true, index: true },
    frequency: { type: String, enum: [...CONTRACT_FREQUENCIES], default: 'quarterly' },
    visits: { type: [visitSchema], default: [] },
    technicianId: { type: Schema.Types.ObjectId, ref: 'User' },
    technicianName: { type: String, trim: true, maxlength: 80 },
    payments: { type: [paymentSchema], default: [] },
    note: { type: String, trim: true, maxlength: 1000 },
    cancelled: { type: Boolean, default: false, index: true },
    cancelledAt: { type: Date },
    renewedFromId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    renewedToId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

export const Contract = mongoose.model<IContract>('Contract', contractSchema);

export const SUPPORT_STATUSES = ['open', 'in_progress', 'closed'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export const SUPPORT_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const SUPPORT_CATEGORIES = ['complaint', 're_treatment', 'service_request', 'billing', 'other'] as const;

/** A client's call: complaint, re-treatment request… tracked until closed. */
export interface ISupportCall extends Document {
  callNo: number;
  customerId?: Types.ObjectId;
  contractId?: Types.ObjectId;
  bookingId?: Types.ObjectId;
  clientName: string;
  clientPhone?: string;
  address?: string;
  issue: string;
  category: (typeof SUPPORT_CATEGORIES)[number];
  priority: (typeof SUPPORT_PRIORITIES)[number];
  status: SupportStatus;
  technicianId?: Types.ObjectId;
  technicianName?: string;
  openedOn: string;
  closedAt?: Date;
  resolution?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const supportSchema = new Schema<ISupportCall>(
  {
    callNo: { type: Number, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User' },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    clientName: { type: String, required: true, trim: true, maxlength: 120 },
    clientPhone: { type: String, trim: true, maxlength: 20 },
    address: { type: String, trim: true, maxlength: 400 },
    issue: { type: String, required: true, trim: true, maxlength: 1000 },
    category: { type: String, enum: [...SUPPORT_CATEGORIES], default: 'complaint' },
    priority: { type: String, enum: [...SUPPORT_PRIORITIES], default: 'normal' },
    status: { type: String, enum: [...SUPPORT_STATUSES], default: 'open', index: true },
    technicianId: { type: Schema.Types.ObjectId, ref: 'User' },
    technicianName: { type: String, trim: true, maxlength: 80 },
    openedOn: { type: String, required: true, index: true },
    closedAt: { type: Date },
    resolution: { type: String, trim: true, maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

export const SupportCall = mongoose.model<ISupportCall>('SupportCall', supportSchema);
