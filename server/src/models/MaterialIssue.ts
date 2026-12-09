import mongoose, { Document, Schema, Types } from 'mongoose';

export const MATERIAL_UNITS = ['ml', 'l', 'g', 'kg', 'pcs', 'bottle', 'packet', 'box', 'can'] as const;
export type MaterialUnit = (typeof MATERIAL_UNITS)[number];

/** Material handed to a technician (Business → Material): which item, how much, on which day. */
export interface IMaterialIssue extends Document {
  /** YYYY-MM-DD (business day). */
  date: string;
  technicianId: Types.ObjectId;
  /** Chemical / item name, e.g. "Gel bait", "Imidacloprid 30%". */
  item: string;
  quantity: number;
  unit: MaterialUnit;
  note?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const materialIssueSchema = new Schema<IMaterialIssue>(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    technicianId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    item: { type: String, required: true, trim: true, maxlength: 80 },
    quantity: { type: Number, required: true, min: 0.01 },
    unit: { type: String, enum: MATERIAL_UNITS, required: true, default: 'pcs' },
    note: { type: String, trim: true, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

materialIssueSchema.index({ date: -1, createdAt: -1 });
materialIssueSchema.index({ technicianId: 1, date: -1 });

export const MaterialIssue = mongoose.model<IMaterialIssue>('MaterialIssue', materialIssueSchema);
