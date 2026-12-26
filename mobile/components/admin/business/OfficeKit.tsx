import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { BizChoice, BizDateField, BizField, BizPill, BizSheet } from '@/components/admin/business/BizKit';
import { formatDayKey, istTodayKey } from '@/components/admin/DateRangePicker';
import { formatINR } from '@/components/charts/chartFormat';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { callPhone, openExternalUrl, whatsAppNumber } from '@/lib/contact';
import { printHtmlDocument } from '@/lib/invoicePrint';
import { haptic } from '@/lib/motion';
import type { Bill, BillPayment, BillState, PartPaymentMode } from '@/types/office';

export const PART_MODE_LABELS: Record<PartPaymentMode, string> = {
  cash: 'Cash',
  upi: 'UPI',
  bank: 'Bank transfer',
  card: 'Card',
  cheque: 'Cheque',
};
export const PART_MODES = Object.keys(PART_MODE_LABELS) as PartPaymentMode[];

export const BILL_STATE: Record<BillState, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Not paid', tone: 'warning' },
  partial: { label: 'Part paid', tone: 'sky' },
  paid: { label: 'Paid', tone: 'success' },
};

/** "₹1,179.00" — the way the bill boxes show money. */
export function rupees2(n: number): string {
  return `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** WhatsApp text asking the customer to pay what is due. */
export function paymentReminderText(bill: Bill, businessName = 'Mr Antidot'): string {
  return [
    `Namaste ${bill.customer.name},`,
    `${businessName} ka bill ${bill.invoiceNumber} (${bill.serviceName}, ${formatDayKey(bill.billDate, true)}):`,
    `Total ${formatINR(bill.total)} · Paid ${formatINR(bill.paid)} · Baaki ${formatINR(bill.due)}.`,
    'Kripya baaki payment jaldi kar dijiye. Dhanyavaad!',
  ].join('\n');
}

export function sendPaymentReminder(bill: Bill): void {
  const to = whatsAppNumber(bill.customer.phone);
  if (!to) {
    Toast.show({ type: 'error', text1: 'No mobile number for this customer' });
    return;
  }
  openExternalUrl(`https://wa.me/${to}?text=${encodeURIComponent(paymentReminderText(bill))}`);
}

/** Three boxes from the bill: Total bill · Paid · Outstanding. */
export function MoneyBoxes({ total, paid, due }: { total: number; paid: number; due: number }) {
  return (
    <View style={styles.boxes}>
      <View style={[styles.box, styles.boxTotal]}>
        <Text style={styles.boxLabel}>Total bill</Text>
        <Text style={[styles.boxValue, { color: colors.amberInk }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
          {rupees2(total)}
        </Text>
      </View>
      <View style={[styles.box, styles.boxPaid]}>
        <Text style={styles.boxLabel}>Paid</Text>
        <Text style={[styles.boxValue, { color: colors.forest }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
          {rupees2(paid)}
        </Text>
      </View>
      <View style={[styles.box, due > 0 ? styles.boxDue : styles.boxPaid]}>
        <Text style={styles.boxLabel}>Outstanding</Text>
        <Text
          style={[styles.boxValue, { color: due > 0 ? colors.error : colors.forest }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
        >
          {rupees2(due)}
        </Text>
      </View>
    </View>
  );
}

/** Phone card for a bill (Payment outstanding / Invoices). */
export function BillCard({
  bill,
  onPress,
  footer,
  extraLine,
}: {
  bill: Bill;
  onPress?: () => void;
  footer?: ReactNode;
  extraLine?: string;
}) {
  const state = BILL_STATE[bill.state];
  return (
    <View style={[styles.card, bill.state === 'pending' && styles.cardPending]}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={`${bill.customer.name}, bill ${bill.invoiceNumber}, outstanding ${formatINR(bill.due)}`}
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        <View style={styles.cardHead}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle} numberOfLines={2}>
              {bill.customer.name}
            </Text>
            <Text style={styles.cardSub} numberOfLines={1}>
              {bill.invoiceNumber} · {bill.serviceName}
            </Text>
          </View>
          <StatusBadge label={state.label} tone={state.tone} />
        </View>
        <MoneyBoxes total={bill.total} paid={bill.paid} due={bill.due} />
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Phone</Text>
          <Text style={styles.metaValue} numberOfLines={1}>
            {bill.customer.phone || '—'}
          </Text>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Bill date</Text>
          <Text style={styles.metaValue} numberOfLines={1}>
            {formatDayKey(bill.billDate, true)}
            {bill.due > 0 && bill.daysOld > 0 ? ` · ${bill.daysOld} ${bill.daysOld === 1 ? 'day' : 'days'} ago` : ''}
          </Text>
        </View>
        {extraLine ? <Text style={styles.extra}>{extraLine}</Text> : null}
      </Pressable>
      {footer ? <View style={styles.cardFooter}>{footer}</View> : null}
    </View>
  );
}

/** Call / WhatsApp / record buttons under a bill. */
export function BillActions({ bill, onRecord }: { bill: Bill; onRecord?: () => void }) {
  return (
    <>
      {onRecord && bill.due > 0 ? <BizPill label="Record payment" tone="strong" onPress={onRecord} /> : null}
      {onRecord && bill.due <= 0 && bill.payments.length ? <BizPill label="Payments" onPress={onRecord} /> : null}
      {bill.customer.phone ? <BizPill label="Call" onPress={() => callPhone(bill.customer.phone!)} /> : null}
      {bill.customer.phone && bill.due > 0 ? <BizPill label="WhatsApp reminder" onPress={() => sendPaymentReminder(bill)} /> : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Record a part payment                                               */
/* ------------------------------------------------------------------ */

export type PayTarget = {
  id: string;
  /** Where the money goes: a job's bill (default) or an AMC contract. */
  kind?: 'booking' | 'contract';
  invoiceNumber?: string;
  customerName: string;
  total: number;
  paid: number;
  due: number;
  payments: BillPayment[];
};

export function billTarget(bill: Bill): PayTarget {
  return {
    id: bill.id,
    kind: bill.kind === 'contract' ? 'contract' : 'booking',
    invoiceNumber: bill.invoiceNumber,
    customerName: bill.customer.name,
    total: bill.total,
    paid: bill.paid,
    due: bill.due,
    payments: bill.payments,
  };
}

/**
 * Sheet to write down money the customer paid (all of it or a part). Server:
 * POST /admin/office/payments/:bookingId · DELETE /admin/office/payments/:bookingId/:paymentId → { bill }.
 */
export function RecordPaymentSheet({
  target,
  onClose,
  onSaved,
}: {
  target: PayTarget | null;
  onClose: () => void;
  onSaved: (bill: Bill | null) => void;
}) {
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<PartPaymentMode>('cash');
  const [date, setDate] = useState(istTodayKey());
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<PayTarget | null>(target);

  useEffect(() => {
    setCurrent(target);
    if (target) {
      setAmount(target.due > 0 ? String(Math.round(target.due)) : '');
      setMode('cash');
      setDate(istTodayKey());
      setRef('');
      setNote('');
    }
  }, [target]);

  const value = Math.round(Number(amount.replace(/[,\s₹]/g, '')));
  const due = current?.due ?? 0;
  const ok = Number.isFinite(value) && value >= 1 && value <= due;
  const after = ok ? due - value : due;

  async function save() {
    if (!current || !ok || busy) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ bill: Bill }>(
        current.kind === 'contract' ? `/admin/amc/contracts/${current.id}/payments` : `/admin/office/payments/${current.id}`,
        { amount: value, mode, date, ref: ref.trim(), note: note.trim() },
        { skipErrorToast: true },
      );
      haptic('success');
      Toast.show({
        type: 'success',
        text1: `${formatINR(value)} recorded`,
        text2: data.bill && data.bill.due > 0 ? `${formatINR(data.bill.due)} still due` : 'Bill fully paid',
      });
      onSaved(data.bill ?? null);
      onClose();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not record the payment') });
    } finally {
      setBusy(false);
    }
  }

  async function remove(p: BillPayment) {
    if (!current) return;
    const yes = await confirmAsync({
      title: 'Remove this payment?',
      message: `${formatINR(p.amount)} (${p.modeLabel}, ${formatDayKey(p.date, true)}) comes off the bill’s paid amount.`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!yes) return;
    setBusy(true);
    try {
      const { data } = await api.delete<{ bill: Bill }>(
        current.kind === 'contract' ? `/admin/amc/contracts/${current.id}/payments/${p.id}` : `/admin/office/payments/${current.id}/${p.id}`,
        { skipErrorToast: true },
      );
      Toast.show({ type: 'success', text1: 'Payment removed' });
      if (data.bill) setCurrent(billTarget(data.bill));
      onSaved(data.bill ?? null);
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not remove the payment') });
    } finally {
      setBusy(false);
    }
  }

  const history = useMemo(() => [...(current?.payments ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1)), [current]);

  return (
    <BizSheet
      visible={target !== null}
      title={due > 0 ? 'Record payment' : 'Payments'}
      subtitle={
        current
          ? `${current.customerName}${current.invoiceNumber ? ` · ${current.invoiceNumber}` : ''} · bill ${formatINR(current.total)}`
          : undefined
      }
      onClose={onClose}
      busy={busy}
      canSave={ok}
      saveLabel={ok ? `Save ${formatINR(value)}` : 'Save'}
      onSave={() => void save()}
    >
      {current ? <MoneyBoxes total={current.total} paid={current.paid} due={current.due} /> : null}
      {due > 0 ? (
        <>
          <BizField
            label="Amount received"
            value={amount}
            onChangeText={(t) => setAmount(t.replace(/[^\d,]/g, ''))}
            placeholder="0"
            keyboardType="number-pad"
            prefix="₹"
            maxLength={10}
            hint={
              !amount
                ? `Up to ${formatINR(due)} is due`
                : value > due
                  ? `Only ${formatINR(due)} is due on this bill`
                  : after > 0
                    ? `Part payment — ${formatINR(after)} will still be due`
                    : 'Full payment — the bill becomes Paid'
            }
          />
          <View style={styles.quick}>
            <BizPill label={`Full ${formatINR(due)}`} onPress={() => setAmount(String(Math.round(due)))} />
            {due >= 200 ? <BizPill label={`Half ${formatINR(Math.round(due / 2))}`} onPress={() => setAmount(String(Math.round(due / 2)))} /> : null}
          </View>
          <BizChoice
            label="How did the customer pay"
            options={PART_MODES.map((m) => ({ key: m, label: PART_MODE_LABELS[m] }))}
            value={mode}
            onChange={(k) => setMode(k as PartPaymentMode)}
          />
          <BizDateField label="Date received" value={date} onChange={(k) => setDate(k || istTodayKey())} past={730} future={0} />
          <BizField
            label={mode === 'cheque' ? 'Cheque number' : 'UPI / bank reference (optional)'}
            value={ref}
            onChangeText={setRef}
            placeholder={mode === 'cash' ? 'e.g. receipt no.' : 'e.g. UTR 4321…'}
            maxLength={120}
          />
          <BizField label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. paid by manager" maxLength={300} />
        </>
      ) : (
        <Text style={styles.paidNote}>This bill is fully paid.</Text>
      )}
      {history.length ? (
        <View style={styles.history}>
          <Text style={styles.historyTitle}>Payments so far</Text>
          {history.map((p) => (
            <View key={p.id} style={styles.historyRow}>
              <View style={styles.flex}>
                <Text style={styles.historyAmount}>
                  {formatINR(p.amount)} · {p.modeLabel}
                </Text>
                <Text style={styles.historyMeta} numberOfLines={2}>
                  {[formatDayKey(p.date, true), p.ref ? `Ref ${p.ref}` : '', p.note, `by ${p.byName}`].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <BizPill label="Remove" onPress={() => void remove(p)} />
            </View>
          ))}
        </View>
      ) : null}
    </BizSheet>
  );
}

/* ------------------------------------------------------------------ */
/* Print (web)                                                         */
/* ------------------------------------------------------------------ */

export function escapeHtml(s: string | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Opens a print window (web) with the given HTML body; the browser's "Save as PDF" makes the PDF. */
export function printHtml(title: string, bodyHtml: string): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    Toast.show({ type: 'info', text1: 'Open the admin in a browser to print or save as PDF' });
    return false;
  }
  // Printed from a hidden frame (no pop-up to allow); "Save as PDF" in the print window makes the PDF.
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
*{box-sizing:border-box}body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a22;margin:0;padding:28px;font-size:13px}
h1{font-size:20px;margin:0}.logo{display:block;height:52px;width:auto;max-width:280px;margin:0 0 6px}h2{font-size:15px;margin:22px 0 8px}.muted{color:#5d6b62}.head{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #1f6b3a;padding-bottom:12px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin-top:12px}.grid b{display:inline-block;min-width:110px;color:#5d6b62;font-weight:600}
table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border:1px solid #d6ddd8;padding:7px 8px;text-align:left;vertical-align:top}th{background:#eef5f0;font-size:12px}
.lvl{font-weight:700;padding:2px 8px;border-radius:10px;font-size:11px;display:inline-block}.nil{background:#e8f5ec;color:#1f6b3a}.low{background:#eef6fb;color:#1d5d85}.medium{background:#fff4dc;color:#8a5a00}.high{background:#fde8e8;color:#a12626}
.photos img{width:110px;height:82px;object-fit:cover;border-radius:6px;margin:4px 4px 0 0;border:1px solid #d6ddd8}
.sign{display:flex;justify-content:space-between;margin-top:46px}.sign div{border-top:1px solid #1d2a22;width:220px;text-align:center;padding-top:6px}
@media print{body{padding:12mm}button{display:none}}
</style></head><body>${bodyHtml}</body></html>`;
  const ok = printHtmlDocument(doc, title);
  if (!ok) Toast.show({ type: 'error', text1: 'Could not open the print window' });
  return ok;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
  boxes: { flexDirection: 'row', gap: 8, marginTop: spacing.sm, marginBottom: spacing.xs },
  box: { flex: 1, minWidth: 0, borderRadius: 14, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center' },
  boxTotal: { backgroundColor: '#FFF8E8', borderColor: '#F3DFA6' },
  boxPaid: { backgroundColor: '#EEF8F1', borderColor: '#CFE7D6' },
  boxDue: { backgroundColor: '#FFF1EC', borderColor: '#F6D2C4' },
  boxLabel: { fontFamily: fonts.bodyMedium, fontSize: 11.5, color: ui.textSecondary },
  boxValue: { fontFamily: fonts.bodyBold, fontSize: 15, marginTop: 3 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ui.hairline,
    borderTopWidth: 3,
    borderTopColor: '#7BC48F',
    padding: 14,
    marginBottom: 12,
  },
  cardPending: { borderTopColor: '#F2B33D' },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  cardTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: ui.text },
  cardSub: { fontFamily: fonts.body, fontSize: 12.5, color: ui.textSecondary, marginTop: 2 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#FBF8EF',
  },
  metaLabel: { fontFamily: fonts.bodySemi, fontSize: 12.5, color: ui.textSecondary, minWidth: 72 },
  metaValue: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 13, color: colors.amberInk },
  extra: { fontFamily: fonts.body, fontSize: 12, color: ui.textTertiary, marginTop: 6 },
  cardFooter: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4, marginBottom: spacing.sm },
  paidNote: { fontFamily: fonts.bodySemi, fontSize: 13.5, color: colors.forest, marginVertical: spacing.sm },
  history: { marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.border, paddingTop: spacing.sm },
  historyTitle: { fontFamily: fonts.bodySemi, fontSize: 13, color: ui.text, marginBottom: 4 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.border,
  },
  historyAmount: { fontFamily: fonts.bodySemi, fontSize: 13.5, color: ui.text },
  historyMeta: { fontFamily: fonts.body, fontSize: 12, color: ui.textSecondary, marginTop: 1 },
});
