import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useLocalSearchParams } from 'expo-router';
import { contractLeft, sendRenewalReminder } from '@/components/admin/amc/ContractCard';
import { BizCard, BizChoice, BizDateField, BizField, BizPill, BizSheet, TechnicianField, type TechPick } from '@/components/admin/business/BizKit';
import { istTodayKey } from '@/components/admin/DateRangePicker';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminListShell, AdminSectionTitle } from '@/components/kit/AdminListShell';
import { Spinner } from '@/components/ui/Spinner';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { callPhone } from '@/lib/contact';
import { haptic } from '@/lib/motion';
import { adminRoutes, appPush, appReplace } from '@/lib/routes';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { ContractFrequency, ContractPayment, ContractRow, ContractState, ContractVisit } from '@/types/amc';

const STATE: Record<ContractState, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  expiring: { label: 'Ending soon', tone: 'warning' },
  expired: { label: 'Ended', tone: 'danger' },
  renewed: { label: 'Renewed', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const MODES = [
  { key: 'cash', label: 'Cash' },
  { key: 'upi', label: 'UPI' },
  { key: 'bank', label: 'Bank' },
  { key: 'card', label: 'Card' },
  { key: 'cheque', label: 'Cheque' },
];

const FREQS: { key: ContractFrequency; label: string }[] = [
  { key: 'monthly', label: 'Monthly' },
  { key: 'bi_monthly', label: 'Every 2 months' },
  { key: 'quarterly', label: 'Quarterly' },
  { key: 'four_monthly', label: 'Every 4 months' },
  { key: 'half_yearly', label: 'Half yearly' },
  { key: 'yearly', label: 'Yearly' },
  { key: 'one_time', label: 'One visit' },
];

type EditForm = {
  clientName: string;
  clientPhone: string;
  address: string;
  city: string;
  serviceName: string;
  charges: string;
  fromDate: string;
  toDate: string;
  frequency: ContractFrequency;
  note: string;
  technician: TechPick | null;
  techChanged: boolean;
};

function editFormOf(c: ContractRow): EditForm {
  return {
    clientName: c.clientName,
    clientPhone: c.clientPhone ?? '',
    address: c.address ?? '',
    city: c.city ?? '',
    serviceName: c.serviceName,
    charges: String(c.charges),
    fromDate: c.fromDate,
    toDate: c.toDate,
    frequency: c.frequency,
    note: c.note ?? '',
    technician: c.technicianId ? { id: c.technicianId, name: c.technicianName ?? 'Technician' } : null,
    techChanged: false,
  };
}

function contractDate(key?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  if (!m) return key ?? '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ContractDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const [contract, setContract] = useState<ContractRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('upi');
  const [payDate, setPayDate] = useState(istTodayKey());
  const [edit, setEdit] = useState<EditForm | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const { data } = await api.get<{ contract: ContractRow }>(`/admin/amc/contracts/${id}`, { ...screenLoadConfig, skipCache: true });
      setContract(data.contract);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load this contract'));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);
  useStaleFocusRefresh(() => load(), 20_000);

  const saveEdit = async () => {
    if (!edit || busy) return;
    setBusy(true);
    try {
      const { data } = await api.patch<{ contract: ContractRow }>(
        `/admin/amc/contracts/${id}`,
        {
          clientName: edit.clientName.trim(),
          clientPhone: edit.clientPhone.trim(),
          address: edit.address.trim(),
          city: edit.city.trim(),
          serviceName: edit.serviceName.trim(),
          charges: Number(edit.charges.replace(/,/g, '')),
          fromDate: edit.fromDate,
          toDate: edit.toDate,
          frequency: edit.frequency,
          note: edit.note.trim(),
          ...(edit.techChanged ? { technicianId: edit.technician?.id ?? '' } : {}),
        },
        { skipErrorToast: true },
      );
      setContract(data.contract);
      setEdit(null);
      haptic('success');
      Toast.show({ type: 'success', text1: `${data.contract.code} saved` });
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the contract') });
    } finally {
      setBusy(false);
    }
  };

  const removePayment = async (p: ContractPayment) => {
    const ok = await confirmAsync({
      title: `Remove ${formatINR(p.amount)}?`,
      message: `The ${p.modeLabel} payment of ${contractDate(p.date)} comes off this contract and the amount shows as due again.`,
      confirmLabel: 'Remove payment',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.delete<{ contract: ContractRow }>(`/admin/amc/contracts/${id}/payments/${p.id}`, { skipErrorToast: true });
      setContract(data.contract);
      haptic('success');
      Toast.show({ type: 'success', text1: 'Payment removed' });
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not remove the payment') });
    } finally {
      setBusy(false);
    }
  };

  const setVisit = async (v: ContractVisit, done: boolean) => {
    setBusy(true);
    try {
      const { data } = await api.post<{ contract: ContractRow }>(`/admin/amc/contracts/${id}/visits/${v.id}`, { done }, { skipErrorToast: true });
      setContract(data.contract);
      haptic('success');
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not update the visit') });
    } finally {
      setBusy(false);
    }
  };

  const recordPay = async () => {
    if (!contract || busy) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ contract: ContractRow }>(
        `/admin/amc/contracts/${id}/payments`,
        { amount: Number(amount), mode, date: payDate },
        { skipErrorToast: true },
      );
      setContract(data.contract);
      setPayOpen(false);
      setAmount('');
      haptic('success');
      Toast.show({ type: 'success', text1: data.contract.due > 0 ? `${formatINR(data.contract.due)} still due` : 'Contract fully paid' });
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not record the payment') });
    } finally {
      setBusy(false);
    }
  };

  const renew = async () => {
    if (!contract) return;
    const ok = await confirmAsync({
      title: `Renew ${contract.code}?`,
      message: 'A new contract starts the day after this one ends, with the same client, service and charges.',
      confirmLabel: 'Renew',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ contract: ContractRow }>(`/admin/amc/contracts/${id}/renew`, {}, { skipErrorToast: true });
      haptic('success');
      Toast.show({ type: 'success', text1: `${data.contract.code} created` });
      appReplace(adminRoutes.contract(data.contract.id));
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not renew the contract') });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!contract) return;
    const ok = await confirmAsync({
      title: `Cancel ${contract.code}?`,
      message: `${contract.clientName} will drop off the expiry list. Visits already done stay on record.`,
      confirmLabel: 'Cancel contract',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.patch<{ contract: ContractRow }>(`/admin/amc/contracts/${id}`, { cancelled: true }, { skipErrorToast: true });
      setContract(data.contract);
      haptic('success');
      Toast.show({ type: 'success', text1: `${data.contract.code} cancelled` });
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not cancel the contract') });
    } finally {
      setBusy(false);
    }
  };

  const c = contract;
  return (
    <AdminListShell
      title={c ? c.code : 'Contract'}
      subtitle={c ? c.clientName : 'Loading…'}
      backFallback={adminRoutes.contracts}
    >
      {!c && !error ? <Spinner /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {c ? (
        <ScrollView style={styles.flex} contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
          <View style={styles.badgeRow}>
            <StatusBadge label={STATE[c.state].label} tone={STATE[c.state].tone} />
            <Text style={styles.meta}>
              {contractDate(c.fromDate)} – {contractDate(c.toDate)}
              {c.state === 'expiring' || c.state === 'active' ? ` · ${contractLeft(c)}` : ''}
            </Text>
          </View>
          <BizCard
            title={c.serviceName}
            sub={c.frequencyLabel}
            meta={[c.clientPhone, [c.address, c.city].filter(Boolean).join(', '), c.technicianName ? `Technician: ${c.technicianName}` : '']
              .filter(Boolean)
              .join('\n')}
            amount={formatINR(c.charges)}
            amountSub={c.due > 0 ? `${formatINR(c.due)} due · ${formatINR(c.paid)} paid` : 'Fully paid'}
            footer={
              <View style={styles.actions}>
                {c.due > 0 && !c.renewedToId && c.state !== 'cancelled' ? (
                  <BizPill label="Record payment" tone="strong" onPress={() => setPayOpen(true)} />
                ) : null}
                {c.clientPhone ? <BizPill label="Call" onPress={() => callPhone(c.clientPhone!)} /> : null}
                {c.clientPhone && (c.state === 'expiring' || c.state === 'expired' || c.due > 0) ? (
                  <BizPill label="WhatsApp" onPress={() => sendRenewalReminder(c)} />
                ) : null}
                {c.state !== 'cancelled' ? <BizPill label="Edit" onPress={() => setEdit(editFormOf(c))} /> : null}
                {c.state !== 'cancelled' && !c.renewedToId ? <BizPill label="Renew" onPress={() => void renew()} /> : null}
                {c.state !== 'cancelled' && !c.renewedToId ? <BizPill label="Cancel" onPress={() => void cancel()} /> : null}
              </View>
            }
          />
          {c.note ? <Text style={styles.note}>{c.note}</Text> : null}
          {c.renewedFromId ? <BizPill label="Open the earlier contract" onPress={() => appPush(adminRoutes.contract(c.renewedFromId!))} /> : null}
          {c.renewedToId ? <BizPill label="Open the renewed contract" tone="strong" onPress={() => appPush(adminRoutes.contract(c.renewedToId!))} /> : null}
          <AdminSectionTitle flush title="Visits" hint={`${c.visitsDone} of ${c.visitsTotal} done`} />
          {c.visits.length === 0 ? <Text style={styles.meta}>No visits planned for these dates.</Text> : null}
          {c.visits.map((v) => (
            <BizCard
              key={v.id}
              title={contractDate(v.date)}
              sub={v.technicianName || c.technicianName}
              meta={v.note}
              badge={
                v.done
                  ? { label: 'Done', tone: 'success' }
                  : v.date < istTodayKey()
                    ? { label: 'Overdue', tone: 'danger' }
                    : v.date === istTodayKey()
                      ? { label: 'Today', tone: 'warning' }
                      : { label: 'Upcoming', tone: 'info' }
              }
              muted={v.done}
              footer={
                <BizPill
                  label={v.done ? 'Mark not done' : 'Mark done'}
                  tone={v.done ? 'default' : 'strong'}
                  onPress={() => void setVisit(v, !v.done)}
                />
              }
            />
          ))}
          <AdminSectionTitle flush title="Payments" hint={c.payments.length ? `${c.payments.length} recorded` : 'None yet'} />
          {c.payments.length === 0 ? <Text style={styles.meta}>No payment recorded on this contract.</Text> : null}
          {c.payments.map((p) => (
            <BizCard
              key={p.id}
              title={formatINR(p.amount)}
              sub={`${p.modeLabel} · ${contractDate(p.date)}`}
              meta={p.note || p.byName}
              footer={<BizPill label="Remove" onPress={() => void removePayment(p)} />}
            />
          ))}
        </ScrollView>
      ) : null}
      <BizSheet
        visible={payOpen}
        title="Record payment"
        subtitle={c ? `${formatINR(c.due)} still due on ${c.code}` : undefined}
        onClose={() => setPayOpen(false)}
        busy={busy}
        canSave={Number(amount) >= 1 && Boolean(payDate)}
        saveLabel="Save payment"
        onSave={() => void recordPay()}
      >
        <BizField label="Amount (₹)" value={amount} onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ''))} placeholder={c ? String(Math.round(c.due)) : '0'} keyboardType="numeric" prefix="₹" />
        <BizChoice label="How they paid" options={MODES} value={mode} onChange={setMode} />
        <BizDateField label="Date received" value={payDate} onChange={(k) => setPayDate(k || istTodayKey())} past={365} future={0} />
      </BizSheet>
      <BizSheet
        visible={Boolean(edit)}
        title={c ? `Edit ${c.code}` : 'Edit contract'}
        subtitle="Changing the dates or visits re-plans the visits not done yet."
        onClose={() => setEdit(null)}
        busy={busy}
        canSave={Boolean(edit && edit.clientName.trim().length > 1 && edit.serviceName.trim().length > 1 && edit.charges.trim() !== '' && edit.fromDate && edit.toDate)}
        saveLabel="Save changes"
        onSave={() => void saveEdit()}
      >
        {edit ? (
          <>
            <BizField label="Client name" value={edit.clientName} onChangeText={(t) => setEdit({ ...edit, clientName: t })} autoCapitalize="words" maxLength={120} />
            <BizField label="Phone" value={edit.clientPhone} onChangeText={(t) => setEdit({ ...edit, clientPhone: t })} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={15} />
            <BizField label="Address" value={edit.address} onChangeText={(t) => setEdit({ ...edit, address: t })} placeholder="Site address" multiline maxLength={400} />
            <BizField label="City" value={edit.city} onChangeText={(t) => setEdit({ ...edit, city: t })} placeholder="e.g. Ahmedabad" autoCapitalize="words" maxLength={60} />
            <BizField label="Service" value={edit.serviceName} onChangeText={(t) => setEdit({ ...edit, serviceName: t })} maxLength={100} />
            <BizField label="Charges (₹)" value={edit.charges} onChangeText={(t) => setEdit({ ...edit, charges: t.replace(/[^\d.]/g, '') })} keyboardType="numeric" prefix="₹" />
            <BizDateField label="From" value={edit.fromDate} onChange={(k) => setEdit({ ...edit, fromDate: k || edit.fromDate })} past={366 * 2} future={366} />
            <BizDateField label="To" value={edit.toDate} onChange={(k) => setEdit({ ...edit, toDate: k || edit.toDate })} past={366} future={366 * 5} />
            <BizChoice label="Visits" options={FREQS} value={edit.frequency} onChange={(k) => setEdit({ ...edit, frequency: k as ContractFrequency })} />
            <TechnicianField value={edit.technician} onChange={(t) => setEdit({ ...edit, technician: t, techChanged: true })} />
            <BizField label="Note" value={edit.note} onChangeText={(t) => setEdit({ ...edit, note: t })} placeholder="Anything the team should know" multiline maxLength={1000} />
          </>
        ) : null}
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { paddingHorizontal: spacing.md, paddingBottom: 40, gap: 10 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: spacing.sm },
  meta: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: ui.textSecondary, flexShrink: 1 },
  note: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: ui.text },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  error: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.error, padding: spacing.md },
});
