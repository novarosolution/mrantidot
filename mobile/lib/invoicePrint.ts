import { Platform } from 'react-native';
import { api } from '@/lib/api';
import type { BookingInvoice } from '@/types/api';

/**
 * Invoice printing on the web (admin in a browser, app on the web): the server sends a ready A4 page
 * (`invoice.html`); it is printed from a hidden frame, so no pop-up is needed. In the print window the
 * browser's "Save as PDF" is the download. Native apps share the text invoice instead.
 */

export const canPrintInvoices = Platform.OS === 'web' && typeof document !== 'undefined';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The printable page; an older server sends no `html`, so the text invoice is printed as it is. */
export function invoiceHtml(inv: BookingInvoice): string {
  if (inv.html) return inv.html;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(inv.invoiceNumber)}</title>
<style>body{font-family:Consolas,Menlo,monospace;font-size:13px;padding:24px;white-space:pre-wrap}</style></head>
<body>${escapeHtml(inv.text)}</body></html>`;
}

/** Prints a whole HTML document from a hidden frame. False when this platform can't print. */
export function printHtmlDocument(html: string, title?: string): boolean {
  if (!canPrintInvoices) return false;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  const pageTitle = document.title;
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    document.title = pageTitle;
    setTimeout(() => frame.remove(), 500);
  };
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) {
      cleanup();
      return;
    }
    // Chrome names the saved PDF after the page title.
    if (title) document.title = title;
    w.addEventListener('afterprint', cleanup, { once: true });
    setTimeout(() => {
      try {
        w.focus();
        w.print();
      } finally {
        // Browsers that return from print() at once still get the frame cleaned up later.
        setTimeout(cleanup, 60_000);
      }
    }, 120);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
  return true;
}

export function printInvoice(inv: BookingInvoice): boolean {
  return printHtmlDocument(invoiceHtml(inv), `${inv.invoiceNumber} ${inv.customer.name}`.trim());
}

/** Loads a booking's invoice and prints it (Invoices list). */
export async function printBookingInvoice(bookingId: string): Promise<boolean> {
  const { data } = await api.get<{ invoice: BookingInvoice }>(`/bookings/${bookingId}/invoice`, { skipErrorToast: true });
  return printInvoice(data.invoice);
}

/**
 * Shares the text invoice from a browser: the system share sheet where there is one, otherwise WhatsApp
 * (the person picks the chat). Returns false when the person closed the share sheet.
 */
export async function shareInvoiceOnWeb(inv: BookingInvoice): Promise<boolean> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { share?: (d: ShareData) => Promise<void> }) : undefined;
  if (nav?.share) {
    try {
      await nav.share({ title: `${inv.invoiceNumber} · ${inv.brand.name}`, text: inv.text });
      return true;
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return false;
      // Share sheet failed (e.g. not allowed here): fall through to WhatsApp.
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(inv.text)}`, '_blank', 'noopener');
  return true;
}
