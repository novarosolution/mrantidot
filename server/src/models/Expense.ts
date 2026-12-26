import mongoose, { Document, Schema, Types } from 'mongoose';

export type ExpenseMode = 'cash' | 'upi' | 'bank';
export const EXPENSE_MODES: readonly ExpenseMode[] = ['cash', 'upi', 'bank'];

export type ExpenseCategory =
  | 'material'
  | 'fuel'
  | 'salary'
  | 'rent'
  | 'bills'
  | 'equipment'
  | 'marketing'
  | 'other';
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  'material',
  'fuel',
  'salary',
  'rent',
  'bills',
  'equipment',
  'marketing',
  'other',
];

/** Money the business paid out (Business → Expenses): to whom, how much, how (cash / UPI / bank). */
export interface IExpense extends Document {
  /** YYYY-MM-DD (business day). */
  date: string;
  /** Person or shop paid. */
  paidTo: string;
  category: ExpenseCategory;
  /** Whole rupees, > 0. */
  amount: number;
  mode: ExpenseMode;
  /** Bill / UPI reference. */
  reference?: string;
  note?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const expenseSchema = new Schema<IExpense>(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    paidTo: { type: String, required: true, trim: true, maxlength: 80 },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true, default: 'other' },
    amount: { type: Number, required: true, min: 1 },
    mode: { type: String, enum: EXPENSE_MODES, required: true, default: 'cash' },
    reference: { type: String, trim: true, maxlength: 80 },
    note: { type: String, trim: true, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true },
);

expenseSchema.index({ date: -1, createdAt: -1 });

export const Expense = mongoose.model<IExpense>('Expense', expenseSchema);
