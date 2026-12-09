import mongoose, { Document, Schema, Types } from 'mongoose';

/** `task` = the admin's own to-do; `service` = follow up a customer's service (repeat visit, AMC, call back). */
export type ReminderKind = 'task' | 'service';
export const REMINDER_KINDS: readonly ReminderKind[] = ['task', 'service'];

/**
 * A to-do for the admin team (Business → Reminders): buy chemical, pay rent, call a customer back for the
 * next treatment. Service reminders carry who and which service.
 */
export interface IReminder extends Document {
  kind: ReminderKind;
  title: string;
  note?: string;
  /** YYYY-MM-DD (business day). */
  dueDate: string;
  /** HH:mm, optional. */
  dueTime?: string;
  customerName?: string;
  customerPhone?: string;
  serviceName?: string;
  done: boolean;
  doneAt?: Date;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reminderSchema = new Schema<IReminder>(
  {
    kind: { type: String, enum: REMINDER_KINDS, required: true, default: 'task' },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    note: { type: String, trim: true, maxlength: 500 },
    dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    dueTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    customerName: { type: String, trim: true, maxlength: 80 },
    customerPhone: { type: String, trim: true, maxlength: 20 },
    serviceName: { type: String, trim: true, maxlength: 80 },
    done: { type: Boolean, required: true, default: false },
    doneAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

reminderSchema.index({ done: 1, dueDate: 1 });

export const Reminder = mongoose.model<IReminder>('Reminder', reminderSchema);
