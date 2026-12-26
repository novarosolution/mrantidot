import { Linking } from 'react-native';
import { appToast } from '@/lib/toast';

/** Toast text when the phone / WhatsApp / mail app can't be opened — pass the admin copy from screens. */
export type ContactFailCopy = { contactOpenFailed: string; contactOpenFailedSub: string };

const FALLBACK: ContactFailCopy = {
  contactOpenFailed: 'Could not open link',
  contactOpenFailedSub: 'Please try again from your phone app',
};

function open(url: string, copy: ContactFailCopy = FALLBACK) {
  Linking.openURL(url).catch(() => appToast.error(copy.contactOpenFailed, copy.contactOpenFailedSub));
}

export function callPhone(phone: string, copy?: ContactFailCopy) {
  open(`tel:${phone.replace(/[^\d+]/g, '')}`, copy);
}

/**
 * Number for wa.me: digits only, with country code. A bare 10-digit number, or one written with a leading 0
 * (08320…), is treated as Indian (+91). Undefined when there is no usable number.
 */
export function whatsAppNumber(phone?: string | null): string | undefined {
  let n = (phone ?? '').replace(/\D/g, '');
  if (n.length === 11 && n.startsWith('0')) n = n.slice(1);
  if (n.length < 10) return undefined;
  return n.length === 10 ? `91${n}` : n;
}

/** Opens a WhatsApp chat with the number. */
export function openWhatsApp(phone: string, copy?: ContactFailCopy) {
  const n = whatsAppNumber(phone);
  if (!n) {
    appToast.error(copy?.contactOpenFailed ?? FALLBACK.contactOpenFailed, 'No mobile number');
    return;
  }
  open(`https://wa.me/${n}`, copy);
}

export function sendEmail(email: string, copy?: ContactFailCopy) {
  open(`mailto:${email}`, copy);
}

/** Opens an admin-provided web link (notifications, banners) — only http(s), never app schemes. */
export function openExternalUrl(url: string, copy?: ContactFailCopy): boolean {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  open(trimmed, copy);
  return true;
}
