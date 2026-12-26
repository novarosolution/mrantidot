import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useLocalSearchParams } from 'expo-router';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import { ContractCard } from '@/components/admin/amc/ContractCard';
import { BizCard, BizChoice, BizDateField, BizField, BizPill, BizSheet } from '@/components/admin/business/BizKit';
import { addDaysKey, istTodayKey } from '@/components/admin/DateRangePicker';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { SegmentedTabs } from '@/components/kit/SegmentedTabs';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { callPhone } from '@/lib/contact';
import { haptic } from '@/lib/motion';
import { adminRoutes, appPush } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { ContractCounts, ContractFrequency, ContractPage, ContractRow, ContractState, SchedulePage, ScheduleVisit } from '@/types/amc';

const STATE: Record<ContractState, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  expiring: { label: 'Ending soon', tone: 'warning' },
  expired: { label: 'Ended', tone: 'danger' },
  renewed: { label: 'Renewed', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const FREQS: { key: ContractFrequency; label: string }[] = [
  { key: 'monthly', label: 'Monthly' },
  { key: 'bi_monthly', label: 'Every 2 months' },
  { key: 'quarterly', label: 'Quarterly' },
  { key: 'four_monthly', label: 'Every 4 months' },
  { key: 'half_yearly', label: 'Half yearly' },
  { key: 'yearly', label: 'Yearly' },
  { key: 'one_time', label: 'One visit' },
];

function contractDate(key?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  if (!m) return key ?? '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function place(c: { address?: string; city?: string }): string {
  return [c.address, c.city].filter(Boolean).join(', ');
}

type Form = {
  clientName: string;
  clientPhone: string;
  address: string;
  serviceName: string;
  charges: string;
  fromDate: string;
  toDate: string;
  frequency: ContractFrequency;
  note: string;
};

function blankForm(): Form {
  const today = istTodayKey();
  return {
    clientName: '',
    clientPhone: '',
    address: '',
    serviceName: 'General Pest Control',
    charges: '',
    fromDate: today,
    toDate: addDaysKey(today, 364),
    frequency: 'yearly',
    note: '',
  };
}

export default function ContractsScreen() {
  const params = useLocalSearchParams<{ tab?: string; state?: string }>();
  const [tab, setTab] = useState<'contracts' | 'visits'>(params.tab === 'visits' ? 'visits' : 'contracts');
  const [state, setState] = useState<keyof ContractCounts>(() =>
    params.state && ['all', 'active', 'expiring', 'expired', 'alerts', 'renewed', 'cancelled'].includes(params.state)
      ? (params.state as keyof ContractCounts)
      : 'alerts',
  );
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState<Form>(blankForm);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (params.tab === 'visits' || params.tab === 'contracts') setTab(params.tab);
  }, [params.tab]);

  const query = useMemo(
    () => ({ state, q: debouncedSearch.trim() || undefined }),
    [state, debouncedSearch],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<ContractPage>('/admin/amc/contracts', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      return { items: data.contracts, meta: data, extra: data.counts };
    },
    [query],
  );

  const list = useAdminPagedList<ContractRow, ContractCounts>({
    fetchPage,
    deps: [query],
    keyOf: (c) => c.id,
    errorMessage: 'Could not load contracts',
  });
  useStaleFocusRefresh(() => list.refresh(), 30_000);
  const counts = list.extra;

  const columns = useMemo<AdminTableColumn<ContractRow>[]>(
    () => [
      {
        key: 'client',
        title: 'Client',
        flex: 1.4,
        minWidth: 180,
        render: (c) => <TableTwoLine title={c.clientName} sub={c.clientPhone || place(c) || c.code} />,
      },
      {
        key: 'service',
        title: 'Service',
        flex: 1.1,
        minWidth: 150,
        render: (c) => <TableTwoLine strong={false} title={c.serviceName} sub={c.frequencyLabel} />,
      },
      {
        key: 'dates',
        title: 'Contract',
        width: 210,
        render: (c) => <TableTwoLine strong={false} title={`${contractDate(c.fromDate)} – ${contractDate(c.toDate)}`} sub={c.code} />,
      },
      { key: 'charges', title: 'Charges', width: 110, align: 'right', render: (c) => <TableText strong>{formatINR(c.charges)}</TableText> },
      {
        key: 'due',
        title: 'Due',
        width: 100,
        align: 'right',
        render: (c) => <TableText color={c.due > 0 ? colors.error : colors.forest}>{formatINR(c.due)}</TableText>,
      },
      { key: 'state', title: 'Status', width: 120, render: (c) => <StatusBadge label={STATE[c.state].label} tone={STATE[c.state].tone} /> },
    ],
    [],
  );

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ contract: ContractRow }>(
        '/admin/amc/contracts',
        {
          clientName: form.clientName.trim(),
          clientPhone: form.clientPhone.trim() || undefined,
          address: form.address.trim() || undefined,
          serviceName: form.serviceName.trim(),
          charges: Number(form.charges.replace(/,/g, '')),
          fromDate: form.fromDate,
          toDate: form.toDate,
          frequency: form.frequency,
          note: form.note.trim() || undefined,
        },
        { skipErrorToast: true },
      );
      haptic('success');
      Toast.show({ type: 'success', text1: `${data.contract.code} added` });
      setAddOpen(false);
      setForm(blankForm());
      await list.refresh();
      appPush(adminRoutes.contract(data.contract.id));
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not add the contract') });
    } finally {
      setBusy(false);
    }
  };

  const chips: { key: keyof ContractCounts; label: string }[] = [
    { key: 'alerts', label: counts ? `Follow up ${counts.alerts}` : 'Follow up' },
    { key: 'expiring', label: counts ? `Ending soon ${counts.expiring}` : 'Ending soon' },
    { key: 'expired', label: counts ? `Ended ${counts.expired}` : 'Ended' },
    { key: 'active', label: counts ? `Active ${counts.active}` : 'Active' },
    { key: 'all', label: counts ? `All ${counts.all}` : 'All' },
  ];

  const header = (
    <View style={styles.header}>
      {counts ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Ending soon', value: counts.expiring, color: counts.expiring ? colors.amberInk : undefined },
            { label: 'Active', value: counts.active, color: colors.forest },
            { label: 'Ended', value: counts.expired, color: counts.expired ? colors.error : undefined },
            { label: 'All', value: counts.all },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Name, phone or address" />
      <AdminFilterChips chips={chips} selected={state} onSelect={(k) => setState(k as keyof ContractCounts)} />
      <Text style={styles.hint}>
        {state === 'alerts'
          ? 'Ending in the next 30 days, and ones that already ended.'
          : state === 'active'
            ? 'Still running, with more than 30 days left.'
            : state === 'expired'
              ? 'The end date has passed and the contract was not renewed.'
              : state === 'expiring'
                ? 'Still running, and the end date is within 30 days.'
                : 'Every contract, including renewed and cancelled.'}
      </Text>
    </View>
  );

  return (
    <AdminListShell
      title="Expiry alerts"
      subtitle={
        counts
          ? `${counts.active + counts.expiring} running · ${counts.expiring} ending soon · ${counts.expired} ended`
          : 'Annual contracts and renewals'
      }
      backFallback={adminRoutes.business}
      rightAction={<AdminAddButton label="New contract" onPress={() => setAddOpen(true)} />}
    >
      <View style={styles.flex}>
        <View style={styles.tabs}>
          <SegmentedTabs
            tabs={[
              { key: 'contracts', label: 'Contracts' },
              { key: 'visits', label: 'Visits due' },
            ]}
            selected={tab}
            onSelect={(k) => setTab(k as 'contracts' | 'visits')}
          />
        </View>
        {tab === 'contracts' ? (
          <AdminPagedList
            list={list}
            columns={columns}
            keyExtractor={(c) => c.id}
            header={header}
            onRowPress={(c) => appPush(adminRoutes.contract(c.id))}
            rowLabel={(c) => `${c.clientName}, ${c.code}, ${STATE[c.state].label}`}
            noun="contracts"
            emptyTitle={debouncedSearch || state !== 'alerts' ? 'No contracts match' : 'Nothing to follow up'}
            emptyMessage={
              debouncedSearch || state !== 'alerts'
                ? 'Try another filter or search.'
                : 'Contracts ending within 30 days, and ones that already ended, show up here.'
            }
            emptyActionLabel="New contract"
            onEmptyAction={() => setAddOpen(true)}
            renderCard={(c) => <ContractCard c={c} onOpen={() => appPush(adminRoutes.contract(c.id))} />}
          />
        ) : (
          <VisitPane search={debouncedSearch} />
        )}
      </View>
      <BizSheet
        visible={addOpen}
        title="New contract"
        subtitle="Dates, charges and how often the technician visits."
        onClose={() => setAddOpen(false)}
        busy={busy}
        canSave={form.clientName.trim().length > 1 && form.serviceName.trim().length > 1 && form.charges.trim() !== '' && Number(form.charges) >= 0 && Boolean(form.fromDate && form.toDate)}
        saveLabel="Add contract"
        onSave={() => void save()}
      >
        <BizField label="Client name" value={form.clientName} onChangeText={(t) => setForm((f) => ({ ...f, clientName: t }))} placeholder="e.g. Jade Foods" autoCapitalize="words" maxLength={120} />
        <BizField label="Phone (optional)" value={form.clientPhone} onChangeText={(t) => setForm((f) => ({ ...f, clientPhone: t }))} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={15} />
        <BizField label="Address (optional)" value={form.address} onChangeText={(t) => setForm((f) => ({ ...f, address: t }))} placeholder="Site address" multiline maxLength={400} />
        <BizField label="Service" value={form.serviceName} onChangeText={(t) => setForm((f) => ({ ...f, serviceName: t }))} placeholder="General Pest Control" maxLength={100} />
        <BizField label="Charges (₹)" value={form.charges} onChangeText={(t) => setForm((f) => ({ ...f, charges: t.replace(/[^\d.]/g, '') }))} placeholder="0" keyboardType="numeric" prefix="₹" />
        <BizDateField
          label="From"
          value={form.fromDate}
          onChange={(k) =>
            // A new start date moves the end date too, so the contract keeps its length (one year by default).
            setForm((f) => {
              const from = k || f.fromDate;
              const span = Math.round((Date.parse(`${f.toDate}T00:00:00Z`) - Date.parse(`${f.fromDate}T00:00:00Z`)) / 86400000);
              return { ...f, fromDate: from, toDate: addDaysKey(from, span > 0 ? span : 364) };
            })
          }
          past={365}
          future={365}
        />
        <BizDateField label="To" value={form.toDate} onChange={(k) => setForm((f) => ({ ...f, toDate: k || f.toDate }))} past={30} future={366 * 5} />
        <BizChoice label="Visits" options={FREQS} value={form.frequency} onChange={(k) => setForm((f) => ({ ...f, frequency: k as ContractFrequency }))} />
        <BizField label="Note (optional)" value={form.note} onChangeText={(t) => setForm((f) => ({ ...f, note: t }))} placeholder="Anything the team should know" multiline maxLength={1000} />
      </BizSheet>
    </AdminListShell>
  );
}

function VisitPane({ search }: { search: string }) {
  const [page, setPage] = useState<SchedulePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [when, setWhen] = useState<'all' | 'overdue' | 'today' | 'upcoming'>('all');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<SchedulePage>('/admin/amc/schedule', {
        ...screenLoadConfig,
        params: { days: 60, q: search || undefined },
        skipCache: true,
      });
      setPage(data);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load visits'));
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  const mark = async (v: ScheduleVisit, done: boolean) => {
    try {
      await api.post(`/admin/amc/contracts/${v.contractId}/visits/${v.visitId}`, { done }, { skipErrorToast: true });
      haptic('success');
      Toast.show({ type: 'success', text1: done ? 'Visit marked done' : 'Visit marked not done' });
      await load();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not update the visit') });
    }
  };

  const rows = (page?.visits ?? []).filter((v) => when === 'all' || v.when === when);

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.visitPad} keyboardShouldPersistTaps="handled">
      <AdminFilterChips
        chips={[
          { key: 'all', label: page ? `Due ${page.counts.overdue + page.counts.today + page.counts.upcoming}` : 'Due' },
          { key: 'overdue', label: page ? `Overdue ${page.counts.overdue}` : 'Overdue' },
          { key: 'today', label: page ? `Today ${page.counts.today}` : 'Today' },
          { key: 'upcoming', label: page ? `Upcoming ${page.counts.upcoming}` : 'Upcoming' },
        ]}
        selected={when}
        onSelect={(k) => setWhen(k as typeof when)}
      />
      {error ? <Text style={styles.hint}>{error}</Text> : null}
      {!error && !page ? <Text style={styles.hint}>Loading visits…</Text> : null}
      {!error && page && rows.length === 0 ? (
        <Text style={styles.hint}>No contract visits in the next 60 days.</Text>
      ) : null}
      {rows.map((v) => (
        <BizCard
          key={v.visitId}
          title={v.clientName}
          sub={`${v.code} · ${v.serviceName}`}
          meta={[contractDate(v.date), v.address, v.technicianName].filter(Boolean).join(' · ')}
          badge={
            v.when === 'overdue'
              ? { label: 'Overdue', tone: 'danger' }
              : v.when === 'today'
                ? { label: 'Today', tone: 'warning' }
                : { label: 'Upcoming', tone: 'sky' }
          }
          onPress={() => appPush(adminRoutes.contract(v.contractId))}
          footer={
            <View style={styles.actions}>
              <BizPill label="Mark done" tone="strong" onPress={() => void mark(v, true)} />
              {v.clientPhone ? <BizPill label="Call" onPress={() => callPhone(v.clientPhone!)} /> : null}
            </View>
          }
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabs: { paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  header: { paddingTop: spacing.sm },
  hint: { fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18, color: ui.textSecondary, marginBottom: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  visitPad: { paddingHorizontal: spacing.md, paddingBottom: 32, gap: 10 },
});
