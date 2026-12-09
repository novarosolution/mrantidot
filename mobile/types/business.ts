/** Business tools (Admin → Business): GET/POST/PATCH/DELETE /admin/business/… */
import type { PageMeta } from '@/types/adminLists';

export type ByAdmin = { id: string; name: string };

/* ---------- Inquiries ---------- */

export type InquirySource = 'call' | 'whatsapp' | 'walk_in' | 'website' | 'reference' | 'other';
export type InquiryStatus = 'new' | 'follow_up' | 'converted' | 'lost';

export type Inquiry = {
  id: string;
  name: string;
  phone: string;
  service?: string;
  city?: string;
  source: InquirySource;
  sourceLabel: string;
  status: InquiryStatus;
  followUpDate?: string;
  followUpDue: boolean;
  note?: string;
  createdBy: ByAdmin;
  createdAt?: string;
  updatedAt?: string;
};

export type InquiryCounts = Record<'all' | InquiryStatus | 'due', number>;
export type InquiriesPage = PageMeta & { inquiries: Inquiry[]; counts: InquiryCounts };

/* ---------- Reminders ---------- */

export type ReminderKind = 'task' | 'service';
export type ReminderState = 'done' | 'overdue' | 'today' | 'upcoming';

export type Reminder = {
  id: string;
  kind: ReminderKind;
  title: string;
  note?: string;
  dueDate: string;
  dueTime?: string;
  customerName?: string;
  customerPhone?: string;
  serviceName?: string;
  done: boolean;
  doneAt?: string;
  state: ReminderState;
  createdBy: ByAdmin;
  createdAt?: string;
};

export type ReminderFilter = 'open' | 'overdue' | 'today' | 'upcoming' | 'done' | 'all';
export type ReminderCounts = Record<ReminderFilter, number>;
export type RemindersPage = PageMeta & { reminders: Reminder[]; counts: ReminderCounts };

/* ---------- Expenses ---------- */

export type ExpenseMode = 'cash' | 'upi' | 'bank';
export type ExpenseCategory = 'material' | 'fuel' | 'salary' | 'rent' | 'bills' | 'equipment' | 'marketing' | 'other';

export type Expense = {
  id: string;
  date: string;
  paidTo: string;
  category: ExpenseCategory;
  amount: number;
  mode: ExpenseMode;
  modeLabel: string;
  reference?: string;
  note?: string;
  createdBy: ByAdmin;
  createdAt?: string;
};

export type ExpenseTotals = {
  count: number;
  total: number;
  cash: number;
  upi: number;
  bank: number;
  counts: Record<'all' | ExpenseMode, number>;
  byCategory: { category: ExpenseCategory; amount: number; count: number }[];
};
export type ExpensesPage = PageMeta & { from?: string; to?: string; expenses: Expense[]; totals: ExpenseTotals };

/* ---------- Material given to technicians ---------- */

export type MaterialUnit = 'ml' | 'l' | 'g' | 'kg' | 'pcs' | 'bottle' | 'packet' | 'box' | 'can';

export type MaterialIssue = {
  id: string;
  date: string;
  technicianId: string;
  technicianName: string;
  item: string;
  quantity: number;
  unit: MaterialUnit;
  note?: string;
  createdBy: ByAdmin;
  createdAt?: string;
};

export type MaterialSummary = {
  entries: number;
  technicians: {
    technicianId: string;
    name: string;
    entries: number;
    items: { item: string; unit: MaterialUnit; quantity: number }[];
  }[];
};
export type MaterialPage = PageMeta & {
  from?: string;
  to?: string;
  issues: MaterialIssue[];
  summary: MaterialSummary;
  itemSuggestions: string[];
  units: MaterialUnit[];
};

/* ---------- Overview ---------- */

export type UpcomingVisit = {
  id: string;
  ref: string;
  status: string;
  date?: string;
  slot?: string;
  time?: string;
  timeConfirmed: boolean;
  serviceName: string;
  customerName: string;
  customerPhone?: string;
  technicianName?: string;
  address?: string;
};

export type MoneyBucket = { amount: number; count: number };

export type BusinessOverview = {
  range: { from: string; to: string };
  today: string;
  customers: { total: number; newInRange: number };
  upcoming: { days: number; count: number; visits: UpcomingVisit[] };
  inquiries: { open: number; new: number; followUpsDue: number; inRange: number; converted: number };
  reminders: { overdue: number; today: number; open: number };
  leave: { totalDays: number; technicians: { technicianId: string; name: string; days: number; requests: number }[] };
  bills: { count: number; total: number };
  money: {
    received: number;
    cash: MoneyBucket;
    bank: MoneyBucket;
    notSet: MoneyBucket;
    byMethod: { key: string; label: string; bucket: 'cash' | 'bank' | 'notSet'; amount: number; count: number }[];
    unpaidCompleted: MoneyBucket;
  };
  expenses: { total: number; count: number; cash: number; upi: number; bank: number };
  material: { entries: number; technicians: number };
};
