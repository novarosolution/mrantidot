import mongoose, { Document, Schema, Types } from 'mongoose';

/** How much pest activity the technician found in one area. */
export const AUDIT_ACTIVITY = ['nil', 'low', 'medium', 'high'] as const;
export type AuditActivity = (typeof AUDIT_ACTIVITY)[number];
export const AUDIT_STATUSES = ['draft', 'submitted'] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

/** One checked area of the site. */
export interface IAuditEntry {
  _id: Types.ObjectId;
  area: string;
  pest?: string;
  activity: AuditActivity;
  observation?: string;
  treatment?: string;
  recommendation?: string;
  photos: string[];
}

/** Site inspection report for a client (commercial kitchens, warehouses…), printable as a PDF. */
export interface IAuditReport extends Document {
  /** 1, 2, 3… shown as AR-0001. */
  reportNo: number;
  /** Visit day (YYYY-MM-DD). */
  date: string;
  serviceName?: string;
  bookingId?: Types.ObjectId;
  technicianId?: Types.ObjectId;
  technicianName: string;
  customerId?: Types.ObjectId;
  clientName: string;
  clientPhone?: string;
  siteName: string;
  siteAddress: string;
  entries: IAuditEntry[];
  /** Overall finding / note for the client. */
  summary?: string;
  /** Next visit the technician suggests (YYYY-MM-DD). */
  nextVisit?: string;
  status: AuditStatus;
  submittedAt?: Date;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const entrySchema = new Schema<IAuditEntry>({
  area: { type: String, required: true, trim: true, maxlength: 80 },
  pest: { type: String, trim: true, maxlength: 80 },
  activity: { type: String, enum: [...AUDIT_ACTIVITY], default: 'nil' },
  observation: { type: String, trim: true, maxlength: 500 },
  treatment: { type: String, trim: true, maxlength: 300 },
  recommendation: { type: String, trim: true, maxlength: 500 },
  photos: { type: [String], default: [] },
});

const auditSchema = new Schema<IAuditReport>(
  {
    reportNo: { type: Number, required: true, unique: true },
    date: { type: String, required: true, trim: true, index: true },
    serviceName: { type: String, trim: true, maxlength: 80 },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    technicianId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    technicianName: { type: String, required: true, trim: true, maxlength: 80 },
    customerId: { type: Schema.Types.ObjectId, ref: 'User' },
    clientName: { type: String, required: true, trim: true, maxlength: 100 },
    clientPhone: { type: String, trim: true, maxlength: 20 },
    siteName: { type: String, required: true, trim: true, maxlength: 100 },
    siteAddress: { type: String, required: true, trim: true, maxlength: 400 },
    entries: { type: [entrySchema], default: [] },
    summary: { type: String, trim: true, maxlength: 1000 },
    nextVisit: { type: String, trim: true },
    status: { type: String, enum: [...AUDIT_STATUSES], default: 'draft', index: true },
    submittedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

export const AuditReport = mongoose.model<IAuditReport>('AuditReport', auditSchema);
