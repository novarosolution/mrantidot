import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * Office employee without an app login (customer care, accounts, supervisor…). Technicians are users;
 * the admin's Employee directory shows both.
 */
export interface IStaff extends Document {
  /** 1, 2, 3… shown as ID. */
  empNo: number;
  name: string;
  phone?: string;
  email?: string;
  designation: string;
  joinedOn?: string;
  /** Monthly salary in ₹ (optional, for the admin's reference). */
  salary?: number;
  address?: string;
  note?: string;
  active: boolean;
  /** The admin account this employee signs in with (Clock in / out from the admin). */
  userId?: Types.ObjectId;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const staffSchema = new Schema<IStaff>(
  {
    empNo: { type: Number, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    designation: { type: String, required: true, trim: true, maxlength: 60 },
    joinedOn: { type: String, trim: true },
    salary: { type: Number, min: 0 },
    address: { type: String, trim: true, maxlength: 300 },
    note: { type: String, trim: true, maxlength: 500 },
    active: { type: Boolean, default: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

export const Staff = mongoose.model<IStaff>('Staff', staffSchema);

export const STAFF_ATTENDANCE = ['present', 'absent', 'half_day', 'leave'] as const;
export type StaffAttendanceStatus = (typeof STAFF_ATTENDANCE)[number];

/** One day of an office employee's attendance, marked by the admin. */
export interface IStaffAttendance extends Document {
  staffId: Types.ObjectId;
  date: string;
  status: StaffAttendanceStatus;
  /** HH:mm the admin noted (optional). */
  inTime?: string;
  outTime?: string;
  note?: string;
  markedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const staffAttendanceSchema = new Schema<IStaffAttendance>(
  {
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    date: { type: String, required: true, trim: true },
    status: { type: String, enum: [...STAFF_ATTENDANCE], required: true },
    inTime: { type: String, trim: true },
    outTime: { type: String, trim: true },
    note: { type: String, trim: true, maxlength: 200 },
    markedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

staffAttendanceSchema.index({ staffId: 1, date: 1 }, { unique: true });

export const StaffAttendance = mongoose.model<IStaffAttendance>('StaffAttendance', staffAttendanceSchema);
