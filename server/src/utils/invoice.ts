import { AppContent, DEFAULT_APP_CONFIG } from '../models/AppContent';
import type { IBooking } from '../models/Booking';
import type { IService } from '../models/Service';
import type { IUser } from '../models/User';
import { getBusinessSettings, listLabel } from './businessSettings';
import { formatScheduleSummary } from './schedule';
import { buildInvoiceHtml } from './invoiceHtml';

function asUser(value: unknown): IUser | undefined {
  if (!value || typeof value !== 'object') return undefined;
  if (!('name' in value)) return undefined;
  return value as IUser;
}

function asService(value: unknown): IService | undefined {
  if (!value || typeof value !== 'object') return undefined;
  if (!('name' in value)) return undefined;
  return value as IService;
}

function oid(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'object' && value !== null && '_id' in value) {
    return String((value as { _id: unknown })._id);
  }
  return String(value);
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function rupee(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export type BookingInvoice = {
  invoiceNumber: string;
  issuedAt: string;
  brand: { name: string; tagline: string };
  support: { phone: string; email: string; hours?: string };
  /** Business details printed on the invoice (Business settings → Tax & invoice); empty fields are left out. */
  seller: { legalName?: string; gstin?: string; address?: string };
  /**
   * GST rate the booking was charged at and its line label ("GST (18%)"), split as charged within the
   * state: CGST (central) + SGST (state), half each — 18% = CGST 9% + SGST 9%.
   */
  tax: { gstPercent: number; label: string; cgstPercent: number; sgstPercent: number; cgst: number; sgst: number };
  /** Closing line (admin footer, or the built-in thank-you). */
  footer: string;
  booking: {
    id: string;
    status: string;
    createdAt?: string;
    completedAt?: string;
    scheduleLabel: string;
    scheduleDate: string;
    scheduleSlot: string;
    scheduleTime?: string;
    address: string;
    propertyType?: string;
    propertyTypeLabel?: string;
    paymentMethod: string;
    paymentMethodLabel: string;
    couponCode?: string;
  };
  customer: {
    id: string;
    name: string;
    phone?: string;
    email?: string;
    city?: string;
  };
  technician?: {
    id: string;
    name: string;
    phone?: string;
  };
  service: {
    id: string;
    name: string;
    category?: string;
    categoryLabel?: string;
    shortDesc?: string;
    iconKey?: string;
    serviceTypes: string[];
    serviceTypeLabels: string[];
    basePrice?: number;
  };
  steps: Array<{
    title: string;
    status: string;
    photoCount: number;
    capturedAt?: string;
  }>;
  /** Extra charges (+) and discounts (−) an admin added, in order — before GST. */
  adjustments: Array<{ label: string; amount: number }>;
  /**
   * Invoice lines: quantity × rate = amount. The service is 1 visit at its price, or — for area-priced
   * services — the area in sq ft at the rate per sq ft; each admin extra charge is its own line.
   * The coupon is not a line (it shows below them as a discount).
   */
  items: Array<{ description: string; detail?: string; qty: number; unit?: string; rate: number; amount: number }>;
  amount: {
    base: number;
    gst: number;
    coupon: number;
    /** Net of `adjustments` (0 when there are none). */
    adjustments: number;
    total: number;
  };
  /** What the customer has paid so far (part payments add up), and what is still due. */
  payment: { status: 'paid' | 'part' | 'unpaid' | 'refunded'; paid: number; due: number };
  text: string;
  /** Printable A4 page (Print / Save as PDF). */
  html: string;
};

/** ₹62.50 keeps its paise (half of an odd GST amount); whole rupees stay ₹63. */
function rupeeExact(n: number): string {
  const v = Math.round(n * 100) / 100;
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function pct(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** GST within the state: CGST + SGST, half each (paise kept so the two add up to the GST exactly). */
export function splitGst(gst: number, gstPercent: number): { cgstPercent: number; sgstPercent: number; cgst: number; sgst: number } {
  const cgst = Math.round((gst / 2) * 100) / 100;
  const sgst = Math.round((gst - cgst) * 100) / 100;
  const half = Math.round((gstPercent / 2) * 100) / 100;
  return { cgstPercent: half, sgstPercent: half, cgst, sgst };
}

/** "-₹200" / "₹500" for a charge line. */
function signedRupee(n: number): string {
  return n < 0 ? `-${rupee(Math.abs(n))}` : rupee(n);
}

const DEFAULT_FOOTER = 'Thank you for choosing trusted pest control & home care.';

function buildInvoiceText(invoice: Omit<BookingInvoice, 'text' | 'html'>): string {
  const lines: string[] = [
    invoice.brand.name.toUpperCase(),
    invoice.brand.tagline,
  ];
  if (invoice.seller.legalName) lines.push(invoice.seller.legalName);
  if (invoice.seller.address) lines.push(invoice.seller.address);
  if (invoice.seller.gstin) lines.push(`GSTIN ${invoice.seller.gstin}`);
  lines.push(
    '',
    // Only a finished job gets an invoice (before that it is an estimate); a bill without GST is not a tax invoice.
    invoice.booking.status !== 'completed'
      ? 'ESTIMATE'
      : invoice.amount.gst > 0 || invoice.tax.gstPercent > 0
        ? 'TAX INVOICE / SERVICE RECEIPT'
        : 'INVOICE / SERVICE RECEIPT',
    `Invoice  ${invoice.invoiceNumber}`,
    `Date     ${new Date(invoice.issuedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`,
    `Status   ${invoice.booking.status.replace(/_/g, ' ')}`,
    '',
    '— Bill to —',
    invoice.customer.name,
  );

  if (invoice.customer.phone) lines.push(`Phone  ${invoice.customer.phone}`);
  if (invoice.customer.email) lines.push(`Email  ${invoice.customer.email}`);
  if (invoice.customer.city) lines.push(`City   ${invoice.customer.city}`);

  lines.push('', '— Service details —', invoice.service.name);
  if (invoice.service.category) lines.push(`Category   ${invoice.service.categoryLabel || invoice.service.category}`);
  if (invoice.service.shortDesc) lines.push(invoice.service.shortDesc);
  if (invoice.service.serviceTypeLabels.length) {
    lines.push(`Coverage   ${invoice.service.serviceTypeLabels.join(', ')}`);
  }
  if (invoice.booking.propertyTypeLabel) {
    lines.push(`Property   ${invoice.booking.propertyTypeLabel}`);
  }
  lines.push(`Visit      ${invoice.booking.scheduleLabel}`);
  lines.push(`Address    ${invoice.booking.address}`);
  if (invoice.technician) {
    lines.push(`Technician ${invoice.technician.name}`);
  }
  if (invoice.booking.couponCode) {
    lines.push(`Coupon     ${invoice.booking.couponCode}`);
  }
  lines.push(`Payment    ${invoice.booking.paymentMethodLabel}`);

  if (invoice.steps.length) {
    lines.push('', '— Treatment steps —');
    invoice.steps.forEach((step, i) => {
      const mark = step.status === 'done' ? '✓' : '·';
      const photos = step.photoCount > 0 ? ` (${step.photoCount} photo${step.photoCount === 1 ? '' : 's'})` : '';
      lines.push(`  ${mark} ${i + 1}. ${step.title}${photos}`);
    });
  }

  lines.push(
    '',
    '— Charges —',
  );
  for (const item of invoice.items) {
    if (item.amount < 0) continue; // discounts follow the coupon line below
    const qty = `${item.qty.toLocaleString('en-IN')}${item.unit ? ` ${item.unit}` : ''}`;
    lines.push(`${item.description}`, `  ${qty} × ${rupeeExact(item.rate)} = ${rupee(item.amount)}`);
  }
  if (invoice.amount.coupon > 0) {
    lines.push(`Coupon discount -${rupee(invoice.amount.coupon)}`);
  }
  for (const line of invoice.adjustments) {
    if (line.amount < 0) lines.push(`${line.label.padEnd(15)} ${signedRupee(line.amount)}`);
  }
  if (invoice.tax.gstPercent > 0 || invoice.amount.gst > 0) {
    lines.push(
      `${`CGST (${pct(invoice.tax.cgstPercent)}%)`.padEnd(15)} ${rupeeExact(invoice.tax.cgst)}`,
      `${`SGST (${pct(invoice.tax.sgstPercent)}%)`.padEnd(15)} ${rupeeExact(invoice.tax.sgst)}`,
    );
  }
  lines.push(`TOTAL           ${rupee(invoice.amount.total)}`);
  if (invoice.booking.status === 'completed' && invoice.payment.status !== 'refunded') {
    lines.push(`Paid            ${rupee(invoice.payment.paid)}`, `Balance due     ${rupee(invoice.payment.due)}`);
  }
  lines.push('');

  if (invoice.support.phone || invoice.support.email) {
    lines.push('— Support —');
    if (invoice.support.phone) lines.push(`Phone  ${invoice.support.phone}`);
    if (invoice.support.email) lines.push(`Email  ${invoice.support.email}`);
    if (invoice.support.hours) lines.push(`Hours  ${invoice.support.hours}`);
    lines.push('');
  }

  lines.push(invoice.footer, `Booking ID ${invoice.booking.id}`);
  return lines.join('\n');
}

/** Build a premium client invoice from a populated booking. */
export async function buildBookingInvoice(booking: IBooking): Promise<BookingInvoice> {
  const [appDoc, settings] = await Promise.all([AppContent.findOne({ key: 'app' }), getBusinessSettings()]);
  const branding = appDoc?.appConfig?.branding ?? DEFAULT_APP_CONFIG.branding;
  const support = appDoc?.appConfig?.support ?? DEFAULT_APP_CONFIG.support;

  const customer = asUser(booking.customerId);
  const technician = asUser(booking.technicianId);
  const service = asService(booking.serviceId);
  const bookingId = oid(booking._id);
  const invoiceNumber = `${settings.invoice.prefix}${bookingId.slice(-8).toUpperCase()}`;
  const propertyType = booking.propertyType;
  const propertyTypeLabel = propertyType ? listLabel(settings.lists.propertyTypes, propertyType) : undefined;
  // The rate is stored with the amount; bookings made before it was stored were all charged 18%.
  const storedPct = (booking.amount as { gstPercent?: unknown } | undefined)?.gstPercent;
  const gstPercent = typeof storedPct === 'number' && Number.isFinite(storedPct) ? storedPct : 18;
  const serviceTypes: string[] = Array.isArray(service?.serviceTypes) ? [...service.serviceTypes] : [];

  const steps = (booking.steps ?? []).map((s) => {
    const photoUrls = Array.isArray(s.photoUrls)
      ? s.photoUrls.filter((u): u is string => typeof u === 'string')
      : [];
    const photoCount = photoUrls.length || (s.photoUrl ? 1 : 0);
    return {
      title: s.title,
      status: s.status,
      photoCount,
      capturedAt: iso(s.capturedAt),
    };
  });

  const adjustments = (booking.adjustments ?? [])
    .filter((a) => a && typeof a.amount === 'number' && a.amount !== 0)
    .map((a) => ({ label: a.label, amount: a.amount }));
  const amount = {
    base: booking.amount?.base ?? 0,
    gst: booking.amount?.gst ?? 0,
    coupon: booking.amount?.coupon ?? 0,
    adjustments: booking.amount?.adjustments ?? adjustments.reduce((sum, a) => sum + a.amount, 0),
    total: booking.amount?.total ?? 0,
  };

  // Lines: the service (1 visit, or the area at the rate per sq ft), then each extra charge.
  const areaSqft =
    booking.option?.key === 'area' ? Number(String(booking.option.label ?? '').replace(/[^\d]/g, '')) || 0 : 0;
  const packageLabel = booking.option && booking.option.key !== 'area' ? booking.option.label : undefined;
  const items: BookingInvoice['items'] = [
    areaSqft > 0
      ? {
          description: service?.name ?? 'Service',
          detail: service?.shortDesc,
          qty: areaSqft,
          unit: 'sq ft',
          rate: Math.round((amount.base / areaSqft) * 100) / 100,
          amount: amount.base,
        }
      : {
          description: packageLabel ? `${service?.name ?? 'Service'} · ${packageLabel}` : (service?.name ?? 'Service'),
          detail: service?.shortDesc,
          qty: 1,
          rate: amount.base,
          amount: amount.base,
        },
    ...adjustments.filter((a) => a.amount > 0).map((a) => ({ description: a.label, qty: 1, rate: a.amount, amount: a.amount })),
  ];

  // Paid so far: the whole bill once marked paid, otherwise the part payments recorded on it.
  const partPaid = (booking.payments ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const paidStatus = booking.paymentStatus;
  const paid = paidStatus === 'paid' ? amount.total : Math.min(amount.total, partPaid);
  const due = paidStatus === 'paid' || paidStatus === 'refunded' ? 0 : Math.max(0, Math.round((amount.total - paid) * 100) / 100);
  const payment: BookingInvoice['payment'] = {
    // Nothing left to pay counts as paid (a ₹0 bill too).
    status: paidStatus === 'refunded' ? 'refunded' : due <= 0 ? 'paid' : paid > 0 ? 'part' : 'unpaid',
    paid: Math.round(paid * 100) / 100,
    due,
  };

  const core: Omit<BookingInvoice, 'text' | 'html'> = {
    invoiceNumber,
    // The invoice date is the day the job was finished (the same date the Invoices list shows), not the day it is printed.
    issuedAt: iso(booking.workCompletedAt) ?? iso(booking.createdAt) ?? new Date().toISOString(),
    brand: {
      name: branding.name || 'Mr Antidot',
      tagline: branding.tagline || 'Trusted pest control & home services',
    },
    support: {
      phone: support.phone,
      email: support.email,
      hours: support.hours,
    },
    seller: {
      ...(settings.invoice.legalName ? { legalName: settings.invoice.legalName } : {}),
      ...(settings.invoice.gstin ? { gstin: settings.invoice.gstin } : {}),
      ...(settings.invoice.address ? { address: settings.invoice.address } : {}),
    },
    tax: { gstPercent, label: `GST (${gstPercent}%)`, ...splitGst(amount.gst, gstPercent) },
    footer: settings.invoice.footer || DEFAULT_FOOTER,
    booking: {
      id: bookingId,
      status: booking.status,
      createdAt: iso(booking.createdAt),
      completedAt: iso(booking.workCompletedAt),
      scheduleLabel: formatScheduleSummary(booking.schedule),
      scheduleDate: booking.schedule?.date ?? '',
      scheduleSlot: booking.schedule?.slot ?? '',
      scheduleTime: booking.schedule?.time,
      address: booking.address,
      propertyType,
      propertyTypeLabel,
      paymentMethod: booking.paymentMethod,
      paymentMethodLabel: listLabel(settings.payments.methods, booking.paymentMethod),
      couponCode: booking.couponCode,
    },
    customer: {
      id: customer ? oid(customer._id) : oid(booking.customerId),
      name: customer?.name ?? 'Customer',
      phone: customer?.phone,
      email: customer?.email,
      city: customer?.city,
    },
    technician: technician
      ? {
          id: oid(technician._id),
          name: technician.name,
          phone: technician.phone,
        }
      : undefined,
    service: {
      id: service ? oid(service._id) : oid(booking.serviceId),
      name: service?.name ?? 'Service',
      category: service?.category,
      categoryLabel: service?.category ? listLabel(settings.lists.categories, service.category) : undefined,
      shortDesc: service?.shortDesc,
      iconKey: service?.iconKey,
      serviceTypes,
      serviceTypeLabels: serviceTypes.map((t) => listLabel(settings.lists.pestTypes, t)),
      basePrice: service?.basePrice,
    },
    steps,
    adjustments,
    items,
    amount,
    payment,
  };

  return { ...core, text: buildInvoiceText(core), html: buildInvoiceHtml(core) };
}
