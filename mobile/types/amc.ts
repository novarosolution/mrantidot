/** Annual contracts, support calls and the reminders hub (`/api/admin/amc`). */

export type ContractState = 'active' | 'expiring' | 'expired' | 'renewed' | 'cancelled';
export type ContractFrequency = 'one_time' | 'monthly' | 'bi_monthly' | 'quarterly' | 'four_monthly' | 'half_yearly' | 'yearly';
export type ContractPayState = 'pending' | 'partial' | 'paid';

export type ContractVisit = {
  id: string;
  date: string;
  done: boolean;
  doneOn?: string;
  technicianName?: string;
  note?: string;
};

export type ContractPayment = {
  id: string;
  amount: number;
  mode: string;
  modeLabel: string;
  date: string;
  ref?: string;
  note?: string;
  byName?: string;
};

export type ContractRow = {
  id: string;
  contractNo: number;
  code: string;
  customerId?: string;
  clientName: string;
  clientPhone?: string;
  clientEmail?: string;
  address?: string;
  city?: string;
  serviceName: string;
  charges: number;
  fromDate: string;
  toDate: string;
  days: number;
  daysLeft: number;
  frequency: ContractFrequency;
  frequencyLabel: string;
  state: ContractState;
  visits: ContractVisit[];
  visitsDone: number;
  visitsTotal: number;
  nextVisit?: string;
  technicianId?: string;
  technicianName?: string;
  paid: number;
  due: number;
  payState: ContractPayState;
  payments: ContractPayment[];
  note?: string;
  renewedFromId?: string;
  renewedToId?: string;
};

export type ContractCounts = {
  all: number;
  active: number;
  expiring: number;
  expired: number;
  alerts: number;
  renewed: number;
  cancelled: number;
};

export type ContractPage = {
  contracts: ContractRow[];
  counts: ContractCounts;
  soonDays: number;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type ScheduleVisit = {
  contractId: string;
  contractNo: number;
  code: string;
  clientName: string;
  clientPhone?: string;
  address?: string;
  serviceName: string;
  technicianName?: string;
  visitId: string;
  date: string;
  done: boolean;
  doneOn?: string;
  note?: string;
  when: 'overdue' | 'today' | 'upcoming' | 'done';
};

export type SchedulePage = {
  today: string;
  days: number;
  visits: ScheduleVisit[];
  counts: { overdue: number; today: number; upcoming: number; done: number };
};

export type SupportStatus = 'open' | 'in_progress' | 'closed';
export type SupportPriority = 'low' | 'normal' | 'high' | 'urgent';
export type SupportCategory = 'complaint' | 're_treatment' | 'service_request' | 'billing' | 'other';

export type SupportCall = {
  id: string;
  callNo: number;
  code: string;
  clientName: string;
  clientPhone?: string;
  address?: string;
  issue: string;
  category: SupportCategory;
  priority: SupportPriority;
  status: SupportStatus;
  technicianId?: string;
  technicianName?: string;
  openedOn: string;
  closedAt?: string;
  resolution?: string;
};

export type SupportCounts = {
  active: number;
  open: number;
  in_progress: number;
  closed: number;
  all: number;
};

export type SupportPage = {
  calls: SupportCall[];
  counts: SupportCounts;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type ClockState = {
  today: string;
  staff: { id: string; code: string; name: string; designation?: string } | null;
  attendance: { status: string; inTime?: string; outTime?: string };
  clockedIn: boolean;
};

export type AmcHub = {
  today: string;
  soonDays: number;
  personal: { open: number; today: number; overdue: number };
  renewals: { expiring: number; expired: number; total: number };
  payments: { count: number; due: number; jobs: number; contracts: number };
  service: {
    contractVisits: number;
    overdue: number;
    bookingsToday: number;
    total: number;
    /** Pending or confirmed bookings with no technician (Services desk → Service manage). */
    unassigned: number;
    /** Open bookings whose visit is today. */
    openToday: number;
  };
  invoices: { today: number; month: number };
  support: { open: number; closedMonth: number; openedMonth: number };
  customers: { total: number; newMonth: number };
  contracts: { active: number };
  inquiries: { new: number; followUp: number; dueToday: number; open: number };
  employees: { staff: number; technicians: number; total: number };
  leave: { pending: number; onLeaveToday: number };
  /** Since the start: completed-job revenue incl. GST (same rule as the dashboard) and every booking made. */
  allTime: { revenue: number; completedJobs: number; bookings: number };
};
