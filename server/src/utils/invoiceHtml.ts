import { BRAND_LOGO_DATA_URI } from './brandLogo';
import type { BookingInvoice } from './invoice';

/**
 * Printable invoice: one self-contained A4 HTML page (inline styles, no images or scripts unless asked),
 * opened by the admin's Print / Download buttons and by the website's "Download invoice".
 * The browser's print dialog prints it or saves it as a PDF.
 */

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(n: number): string {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
}

/** 4130 → "Four Thousand One Hundred Thirty" (Indian grouping: thousand, lakh, crore). */
export function rupeesInWords(amount: number): string {
  let n = Math.round(Math.abs(Number(amount) || 0));
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${crore >= 1000 ? rupeesInWords(crore) : belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  return parts.join(' ');
}

function clock(hhmm?: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  if (!m) return '';
  const h = Number(m[1]);
  const suffix = h >= 12 && h < 24 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m[2] === '00' ? `${h12} ${suffix}` : `${h12}:${m[2]} ${suffix}`;
}

/** "Sat, 21 Nov 2026 · 9 AM – 11 AM" from the booking's date and slot (or exact time). */
function visitLabel(b: { scheduleDate: string; scheduleSlot: string; scheduleTime?: string; scheduleLabel: string }): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b.scheduleDate || '');
  if (!m) return b.scheduleLabel;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const date = d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  let time = '';
  if (b.scheduleTime) time = clock(b.scheduleTime);
  else {
    const [from, to] = (b.scheduleSlot || '').split('-');
    if (from && to) time = `${clock(from)} – ${clock(to)}`;
  }
  return time ? `${date} · ${time}` : date;
}

function day(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export type InvoiceHtmlOptions = {
  /** Open the print dialog as soon as the page loads (the website's Download link). */
  autoPrint?: boolean;
};

export function buildInvoiceHtml(inv: Omit<BookingInvoice, 'text' | 'html'>, opts: InvoiceHtmlOptions = {}): string {
  const completed = inv.booking.status === 'completed';
  const cancelled = inv.booking.status === 'cancelled';
  const hasGst = inv.amount.gst > 0 || inv.tax.gstPercent > 0;
  // Only a finished job gets an invoice; before that the same page is an estimate of the bill.
  const title = completed ? (hasGst ? 'Tax Invoice' : 'Invoice') : 'Estimate';
  const docLabel = completed ? 'Invoice no.' : 'Estimate no.';
  const ref = `#${inv.booking.id.slice(-6).toUpperCase()}`;
  const sellerName = inv.seller.legalName || inv.brand.name;
  const taxable = Math.max(0, inv.amount.base - inv.amount.coupon + (inv.amount.adjustments || 0));
  const pay = inv.payment;
  const due = pay ? pay.due : inv.amount.total;
  const paid = pay ? pay.paid : 0;
  const stamp = cancelled
    ? { cls: 'void', text: 'Cancelled' }
    : pay?.status === 'paid'
      ? { cls: 'paid', text: 'Paid' }
      : pay?.status === 'refunded'
        ? { cls: 'void', text: 'Refunded' }
        : completed && due > 0
          ? { cls: 'due', text: paid > 0 ? 'Part paid' : 'Payment due' }
          : completed
            ? { cls: 'paid', text: inv.amount.total > 0 ? 'Paid' : 'No charge' }
            : null;

  // Description · Qty · Rate · Amount (qty × rate); discounts follow with only an amount.
  const lines: string[] = inv.items.map((it, i) =>
    itemRow(
      i + 1,
      `${esc(it.description)}${it.detail ? `<div class="sub">${esc(it.detail)}</div>` : ''}`,
      `${it.qty.toLocaleString('en-IN')}${it.unit ? ` ${esc(it.unit)}` : ''}`,
      `${money(it.rate)}${it.unit ? `<div class="sub">per ${esc(it.unit)}</div>` : ''}`,
      money(it.amount),
    ),
  );
  if (inv.amount.coupon > 0) {
    lines.push(itemRow('', `Coupon discount${inv.booking.couponCode ? ` <span class="tag">${esc(inv.booking.couponCode)}</span>` : ''}`, '', '', `−${money(inv.amount.coupon)}`, 'disc'));
  }
  for (const a of inv.adjustments) {
    if (a.amount < 0) lines.push(itemRow('', esc(a.label), '', '', `−${money(-a.amount)}`, 'disc'));
  }

  const totals: string[] = [];
  if (hasGst) {
    totals.push(trow('Taxable value', money(taxable)));
    if (inv.tax.gstPercent > 0 || inv.amount.gst > 0) {
      // Within the state GST is charged as CGST + SGST, half each. A ₹0 bill still shows the split.
      totals.push(trow(`CGST @ ${esc(inv.tax.cgstPercent)}%`, money(inv.tax.cgst)));
      totals.push(trow(`SGST @ ${esc(inv.tax.sgstPercent)}%`, money(inv.tax.sgst)));
      totals.push(trow(`Total GST (${esc(inv.tax.gstPercent)}%)`, money(inv.amount.gst), 'sub'));
    } else {
      totals.push(trow(esc(inv.tax.label), money(inv.amount.gst)));
    }
  }
  totals.push(trow('Total', money(inv.amount.total), 'grand'));
  if (completed && pay && pay.status !== 'refunded') {
    totals.push(trow('Paid', money(paid)));
    totals.push(trow('Balance due', money(due), due > 0 ? 'due' : ''));
  }

  const steps = inv.steps.filter((s) => s.title);
  const seller = [
    inv.seller.address ? `<div>${esc(inv.seller.address)}</div>` : '',
    inv.seller.gstin ? `<div><b>GSTIN:</b> ${esc(inv.seller.gstin)}</div>` : '',
    inv.support.phone ? `<div>Phone: ${esc(inv.support.phone)}</div>` : '',
    inv.support.email ? `<div>${esc(inv.support.email)}</div>` : '',
  ].join('');

  const customer = [
    `<div class="name">${esc(inv.customer.name)}</div>`,
    inv.customer.phone ? `<div>Phone: ${esc(inv.customer.phone)}</div>` : '',
    inv.customer.email ? `<div>${esc(inv.customer.email)}</div>` : '',
    inv.booking.address ? `<div>${esc(inv.booking.address)}</div>` : '',
  ].join('');

  const details = [
    ['Service date', visitLabel(inv.booking)],
    ['Property', inv.booking.propertyTypeLabel || inv.booking.propertyType || ''],
    ['Technician', inv.technician?.name ?? ''],
    ['Payment method', inv.booking.paymentMethodLabel],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<div><span>${esc(k)}</span>${esc(v)}</div>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(`${title} ${inv.invoiceNumber} · ${inv.brand.name}`)}</title>
<style>
*{box-sizing:border-box}
html{background:#eef2ef}
body{margin:0;font-family:"Segoe UI",Roboto,-apple-system,Arial,sans-serif;color:#18241c;font-size:13px;line-height:1.45}
.bar{position:sticky;top:0;display:flex;gap:10px;justify-content:center;align-items:center;padding:12px;background:#18241c;color:#fff;font-size:13px}
.bar button{font:inherit;font-weight:600;border:0;border-radius:999px;padding:9px 18px;cursor:pointer;background:#9be15d;color:#0f2a17}
.bar span{opacity:.75}
.page{width:210mm;min-height:297mm;margin:18px auto;background:#fff;padding:16mm 15mm;box-shadow:0 2px 18px rgba(0,0,0,.08);position:relative}
.top{display:flex;justify-content:space-between;gap:24px;padding-bottom:14px;border-bottom:3px solid #1f6b3a}
.brand{font-size:22px;font-weight:800;color:#1f6b3a;letter-spacing:-.2px}
.tagline{color:#5b6b61;margin-bottom:6px}
.seller div{color:#3c4a41}
.logo{display:block;height:15mm;width:auto;max-width:78mm;margin:0 0 8px}
.seller .legal{font-weight:700;font-size:14px;color:#18241c}
.doc{text-align:right;min-width:210px}
.doc h1{margin:0 0 8px;font-size:20px;letter-spacing:1.5px;text-transform:uppercase;color:#18241c}
.doc table{margin-left:auto;border-collapse:collapse}
.doc td{padding:2px 0 2px 14px;text-align:right}
.doc td:first-child{color:#5b6b61}
.cols{display:grid;grid-template-columns:1.1fr 1fr;gap:18px;margin:18px 0}
.box{border:1px solid #dfe6e1;border-radius:8px;padding:10px 12px}
.box h3{margin:0 0 6px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#5b6b61}
.box .name{font-weight:700;font-size:14px}
.facts div{display:flex;gap:10px;padding:1px 0}
.facts span{min-width:108px;color:#5b6b61}
table.items{width:100%;border-collapse:collapse;margin-top:4px}
table.items th{background:#eef5f0;color:#2b3a30;text-align:left;font-size:11px;letter-spacing:.8px;text-transform:uppercase;padding:8px 10px;border-bottom:1px solid #cfdcd3}
table.items th.num,table.items td.num{text-align:right;white-space:nowrap}
table.items th.no,table.items td.no{width:28px;color:#5b6b61}
table.items td.num .sub{font-size:11px}
table.items tr.disc td{color:#1f6b3a}
table.items td{padding:9px 10px;border-bottom:1px solid #edf1ee;vertical-align:top}
.sub{color:#6a786f;font-size:12px;margin-top:2px}
.tag{display:inline-block;border:1px solid #cfdcd3;border-radius:4px;padding:0 5px;font-size:11px;font-weight:700;color:#1f6b3a}
.sum{display:flex;justify-content:space-between;gap:24px;margin-top:12px;align-items:flex-start}
.words{flex:1;color:#3c4a41;padding-top:6px}
.words b{display:block;font-size:11px;letter-spacing:.8px;text-transform:uppercase;color:#5b6b61;margin-bottom:2px}
table.totals{border-collapse:collapse;min-width:260px}
table.totals td{padding:5px 10px}
table.totals td:last-child{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
table.totals tr.sub td{color:#5b6b61;font-size:12px;padding-top:0}
table.totals tr.grand td{border-top:2px solid #18241c;font-size:16px;font-weight:800;padding-top:8px}
table.totals tr.due td{color:#b4231b;font-weight:700}
.stamp{display:inline-block;margin:18px 0 0 6px;transform:rotate(-8deg);border:3px solid;border-radius:8px;padding:3px 14px;font-size:18px;font-weight:800;letter-spacing:2px;text-transform:uppercase;opacity:.85}
.stamp.paid{color:#1f8a46;border-color:#1f8a46}.stamp.due{color:#c0731a;border-color:#c0731a}.stamp.void{color:#b4231b;border-color:#b4231b}
.steps{margin-top:18px}
.steps h3{margin:0 0 6px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#5b6b61}
.steps ol{margin:0;padding-left:18px;columns:2;column-gap:28px}
.foot{margin-top:26px;padding-top:12px;border-top:1px solid #dfe6e1;color:#5b6b61;font-size:12px;display:flex;justify-content:space-between;gap:20px}
.foot .thanks{color:#1f6b3a;font-weight:600}
.sign{text-align:right;min-width:180px}
.sign div{margin-top:34px;border-top:1px solid #8a968e;padding-top:4px}
@page{size:A4;margin:0}
@media print{html{background:#fff}.bar{display:none}.page{margin:0;box-shadow:none;width:auto;min-height:auto}}
@media screen and (max-width:820px){.page{width:auto;margin:0;padding:18px;min-height:0}.cols{grid-template-columns:1fr}.top{flex-direction:column}.doc{text-align:left}.doc table{margin-left:0}.doc td{text-align:left;padding:2px 14px 2px 0}.sum{flex-direction:column-reverse}.steps ol{columns:1}}
</style></head>
<body>
<div class="bar"><button type="button" onclick="window.print()">Print / Save as PDF</button><span>In the print window choose “Save as PDF” to download.</span></div>
<div class="page">
  <div class="top">
    <div class="seller">
      <img class="logo" src="${BRAND_LOGO_DATA_URI}" alt="${esc(inv.brand.name)}">
      ${inv.seller.legalName ? `<div class="legal">${esc(inv.seller.legalName)}</div>` : ''}
      ${seller}
    </div>
    <div class="doc">
      <h1>${esc(title)}</h1>
      <table>
        <tr><td>${esc(docLabel)}</td><td><b>${esc(inv.invoiceNumber)}</b></td></tr>
        <tr><td>Date</td><td>${esc(day(inv.issuedAt))}</td></tr>
        <tr><td>Booking</td><td>${esc(ref)}</td></tr>
      </table>
    </div>
  </div>
  <div class="cols">
    <div class="box"><h3>Bill to</h3>${customer}</div>
    <div class="box facts"><h3>Service details</h3>${details}</div>
  </div>
  <table class="items">
    <thead><tr><th class="no">#</th><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
    <tbody>${lines.join('')}</tbody>
  </table>
  <div class="sum">
    <div class="words"><b>Amount in words</b>Rupees ${esc(rupeesInWords(inv.amount.total))} Only
      ${stamp ? `<div class="stamp ${stamp.cls}">${esc(stamp.text)}</div>` : ''}</div>
    <table class="totals">${totals.join('')}</table>
  </div>
  ${
    steps.length
      ? `<div class="steps"><h3>Treatment included</h3><ol>${steps.map((s) => `<li>${esc(s.title)}</li>`).join('')}</ol></div>`
      : ''
  }
  <div class="foot">
    <div><div class="thanks">${esc(inv.footer)}</div>This is a computer-generated ${completed ? 'invoice' : 'estimate'}; no signature is required.</div>
    <div class="sign"><div>For ${esc(sellerName)}</div></div>
  </div>
</div>
${opts.autoPrint ? '<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},350)})</script>' : ''}
</body></html>`;
}

function itemRow(no: number | string, desc: string, qty: string, rate: string, amount: string, cls = ''): string {
  return `<tr${cls ? ` class="${cls}"` : ''}><td class="no">${no}</td><td>${desc}</td><td class="num">${qty}</td><td class="num">${rate}</td><td class="num">${amount}</td></tr>`;
}

function trow(label: string, amount: string, cls = ''): string {
  return `<tr${cls ? ` class="${cls}"` : ''}><td>${label}</td><td>${amount}</td></tr>`;
}
