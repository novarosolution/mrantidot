import mongoose, { Document, Schema, Types } from 'mongoose';

/** Where the enquiry came from. */
export type InquirySource = 'call' | 'whatsapp' | 'walk_in' | 'website' | 'reference' | 'other';
export const INQUIRY_SOURCES: readonly InquirySource[] = ['call', 'whatsapp', 'walk_in', 'website', 'reference', 'other'];

/** new → follow_up (call back on `followUpDate`) → converted (booked) or lost. */
export type InquiryStatus = 'new' | 'follow_up' | 'converted' | 'lost';
export const INQUIRY_STATUSES: readonly InquiryStatus[] = ['new', 'follow_up', 'converted', 'lost'];

/**
 * A lead the admin wrote down (Business → Inquiries): someone who called, messaged or walked in asking for a
 * service. Website contact-form messages stay in Website → Messages.
 */
export interface IInquiry extends Document {
  name: string;
  phone: string;
  /** Service asked about, as typed or picked. */
  service?: string;
  city?: string;
  source: InquirySource;
  status: InquiryStatus;
  /** YYYY-MM-DD (business day) to call back. */
  followUpDate?: string;
  note?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const inquirySchema = new Schema<IInquiry>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    service: { type: String, trim: true, maxlength: 80 },
    city: { type: String, trim: true, maxlength: 60 },
    source: { type: String, enum: INQUIRY_SOURCES, required: true, default: 'call' },
    status: { type: String, enum: INQUIRY_STATUSES, required: true, default: 'new', index: true },
    followUpDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    note: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

inquirySchema.index({ createdAt: -1 });
inquirySchema.index({ status: 1, followUpDate: 1 });

export const Inquiry = mongoose.model<IInquiry>('Inquiry', inquirySchema);
