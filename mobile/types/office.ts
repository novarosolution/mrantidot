/** Admin → office tools (server: /api/admin/office). */

export type PartPaymentMode = 'cash' | 'upi' | 'bank' | 'card' | 'cheque';
export type BillState = 'pending' | 'partial' | 'paid';

export interface BillPayment {
  id: string;
  amount: number;
  mode: PartPaymentMode;
  modeLabel: string;
  date: string;
  ref?: string;
  note?: string;
  byName: string;
}

/** One completed booking's bill: total, paid so far and what is still due. */
export interface Bill {
  id: string;
  /** 'contract' = an AMC contract's charges (Payment outstanding → AMC contracts). */
  kind?: 'contract';
  ref: string;
  invoiceNumber: string;
  billDate: string;
  daysOld: number;
  customer: { id: string; name: string; phone?: string; email?: string; city?: string };
  serviceName: string;
  taxable: number;
  gst: number;
  gstPercent: number;
  total: number;
  paid: number;
  due: number;
  state: BillState;
  payments: BillPayment[];
}

export type OutstandingStatus = 'due' | 'all' | 'pending' | 'partial' | 'paid';

export interface OutstandingTotals {
  bills: number;
  total: number;
  paid: number;
  due: number;
  counts: { due: number; all: number; pending: number; partial: number; paid: number };
}

export interface OutstandingPage {
  view: 'due' | 'range';
  bills: Bill[];
  totals: OutstandingTotals;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export type InvoiceKind = 'gst' | 'non_gst';

export interface InvoiceTotals {
  count: number;
  taxable: number;
  gst: number;
  total: number;
  counts: { gst: number; non_gst: number };
}

export interface InvoicesPage {
  kind: InvoiceKind;
  invoices: Bill[];
  totals: InvoiceTotals;
  seller: { legalName?: string; gstin?: string; gstPercent: number };
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface ServiceDesk {
  manage: { open: number; unassigned: number; today: number };
  closed: { total: number; today: number };
  audits: { total: number; draft: number; submitted: number };
  outstanding: { count: number; due: number };
}

export type AuditActivity = 'nil' | 'low' | 'medium' | 'high';
export type AuditStatus = 'draft' | 'submitted';

export interface AuditEntry {
  id?: string;
  area: string;
  pest?: string;
  activity: AuditActivity;
  observation?: string;
  treatment?: string;
  recommendation?: string;
  photos: string[];
}

export interface AuditReport {
  id: string;
  reportNo: number;
  code: string;
  date: string;
  serviceName?: string;
  bookingId?: string;
  bookingRef?: string;
  technicianId?: string;
  technicianName: string;
  customerId?: string;
  clientName: string;
  clientPhone?: string;
  siteName: string;
  siteAddress: string;
  summary?: string;
  nextVisit?: string;
  status: AuditStatus;
  submittedAt?: string;
  createdBy: { id: string; name: string };
  createdAt?: string;
  updatedAt?: string;
  stats: { areas: number; high: number; medium: number; low: number; nil: number; photos: number };
  entries?: AuditEntry[];
}

export interface AuditsPage {
  audits: AuditReport[];
  counts: { all: number; draft: number; submitted: number };
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface BusinessCard {
  name: string;
  tagline?: string;
  legalName?: string;
  gstin?: string;
  address?: string;
  phone?: string;
  email?: string;
}

export type AttendanceStatus = 'present' | 'absent' | 'half_day' | 'leave' | 'not_marked';

export interface EmployeeAttendance {
  status: AttendanceStatus;
  inAt?: string;
  outAt?: string;
  inTime?: string;
  outTime?: string;
  note?: string;
}

export interface EmployeeLocation {
  lat: number;
  lng: number;
  address: string;
  at?: string;
  bookingId: string;
  bookingRef: string;
}

export interface Employee {
  kind: 'technician' | 'staff';
  id: string;
  code: string;
  name: string;
  phone?: string;
  email?: string;
  designation: string;
  city?: string;
  joinedOn?: string;
  salary?: number;
  address?: string;
  note?: string;
  active: boolean;
  onDuty?: boolean;
  attendance: EmployeeAttendance;
  todayJobs?: number;
  liveJobs?: number;
  lastLocation?: EmployeeLocation;
}

export interface EmployeesResponse {
  date: string;
  employees: Employee[];
  counts: { all: number; technician: number; staff: number; present: number; absent: number; leave: number; notMarked: number };
  designations: string[];
}

export interface StaffMonth {
  employee: Employee;
  month: string;
  days: { date: string; status: Exclude<AttendanceStatus, 'not_marked'>; inTime?: string; outTime?: string; note?: string }[];
  counts: { present: number; absent: number; half_day: number; leave: number };
}

export interface TechnicianTracking {
  technician: { id: string; name: string; phone?: string; onDuty: boolean };
  today: string;
  attendance: { status: string; inAt?: string; outAt?: string };
  jobs: {
    id: string;
    ref: string;
    status: string;
    slot?: string;
    time?: string;
    serviceName: string;
    customerName: string;
    customerPhone?: string;
    address: string;
    startedAt?: string;
    completedAt?: string;
  }[];
  points: { bookingId: string; bookingRef: string; step: string; lat: number; lng: number; address: string; at?: string }[];
}
