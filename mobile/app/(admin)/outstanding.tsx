import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import { BizPill } from '@/components/admin/business/BizKit';
import {
  BILL_STATE,
  BillActions,
  BillCard,
  RecordPaymentSheet,
  billTarget,
  sendPaymentReminder,
  type PayTarget,
} from '@/components/admin/business/OfficeKit';
import {
  DateRangePicker,
  DEFAULT_RANGE_PRESETS,
  formatDayKey,
  resolveDateRange,
  type DateRangeValue,
} from '@/components/admin/DateRangePicker';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { SegmentedTabs } from '@/components/kit/SegmentedTabs';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, screenLoadConfig } from '@/lib/api';
import { adminRoutes, appPush } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { Bill, OutstandingPage, OutstandingStatus, OutstandingTotals } from '@/types/office';

type View_ = 'due' | 'range';

export default function AdminOutstandingScreen() {
  // Job bills (completed bookings) or AMC contracts (their charges for the whole period).
  // `?source=contracts` opens the contracts tab (Quick actions / Services when only contracts are due).
  const params = useLocalSearchParams<{ source?: string }>();
  const [source, setSource] = useState<'jobs' | 'contracts'>(params.source === 'contracts' ? 'contracts' : 'jobs');
  const [view, setView] = useState<View_>('due');
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: 'thisMonth' });
  const range = resolveDateRange(rangeValue);
  const [status, setStatus] = useState<OutstandingStatus>('due');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [paying, setPaying] = useState<PayTarget | null>(null);

  const effectiveStatus: OutstandingStatus =
    source === 'contracts' ? status : view === 'due' ? (status === 'paid' || status === 'all' ? 'due' : status) : status === 'due' ? 'all' : status;

  const query = useMemo(
    () => ({
      source,
      view,
      ...(source === 'jobs' && view === 'range' && range ? { from: range.from, to: range.to } : {}),
      status: effectiveStatus,
      q: debouncedSearch.trim() || undefined,
    }),
    [source, view, range?.from, range?.to, effectiveStatus, debouncedSearch],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { source: from, ...params } = query;
      const { data } = await api.get<OutstandingPage>(from === 'contracts' ? '/admin/amc/contracts-outstanding' : '/admin/office/outstanding', {
        ...screenLoadConfig,
        params: { ...params, page, limit },
        skipCache: true,
      });
      return { items: data.bills, meta: data, extra: data.totals };
    },
    [query],
  );

  const list = useAdminPagedList<Bill, OutstandingTotals>({
    fetchPage,
    deps: [query],
    keyOf: (b) => b.id,
    errorMessage: 'Could not load the bills',
  });
  // What is due on the other tab, so a total from Quick actions / Services (jobs + contracts) adds up here.
  const [otherDue, setOtherDue] = useState<{ due: number; bills: number } | null>(null);
  const loadOther = useCallback(async () => {
    try {
      const url = source === 'contracts' ? '/admin/office/outstanding' : '/admin/amc/contracts-outstanding';
      const { data } = await api.get<OutstandingPage>(url, {
        ...screenLoadConfig,
        params: { view: 'due', status: 'due', page: 1, limit: 1 },
        skipCache: true,
        skipErrorToast: true,
      });
      setOtherDue({ due: data.totals?.due ?? 0, bills: data.totals?.bills ?? 0 });
    } catch {
      setOtherDue(null);
    }
  }, [source]);
  useEffect(() => {
    void loadOther();
  }, [loadOther]);
  useStaleFocusRefresh(() => {
    void loadOther();
    return list.refresh();
  }, 30_000);
  const totals = list.extra;

  const openPay = useCallback((b: Bill) => setPaying(billTarget(b)), []);

  const columns = useMemo<AdminTableColumn<Bill>[]>(
    () => [
      {
        key: 'customer',
        title: 'Customer',
        flex: 1.4,
        minWidth: 190,
        render: (b) => <TableTwoLine title={b.customer.name} sub={b.customer.phone || b.customer.city} />,
      },
      {
        key: 'bill',
        title: 'Bill',
        flex: 1.2,
        minWidth: 170,
        render: (b) => <TableTwoLine strong={false} title={b.invoiceNumber} sub={b.serviceName} />,
      },
      {
        key: 'date',
        title: 'Bill date',
        width: 120,
        render: (b) => (
          <TableTwoLine
            strong={false}
            title={formatDayKey(b.billDate, true)}
            sub={b.due > 0 && b.daysOld > 0 ? `${b.daysOld} ${b.daysOld === 1 ? 'day' : 'days'} ago` : undefined}
          />
        ),
      },
      { key: 'total', title: 'Total bill', width: 108, align: 'right', render: (b) => <TableText strong>{formatINR(b.total)}</TableText> },
      {
        key: 'paid',
        title: 'Paid',
        width: 100,
        align: 'right',
        render: (b) => <TableText color={b.paid > 0 ? colors.forest : undefined}>{formatINR(b.paid)}</TableText>,
      },
      {
        key: 'due',
        title: 'Outstanding',
        width: 112,
        align: 'right',
        render: (b) => (
          <TableText strong color={b.due > 0 ? colors.error : colors.forest}>
            {formatINR(b.due)}
          </TableText>
        ),
      },
      { key: 'state', title: 'Status', width: 100, render: (b) => <StatusBadge label={BILL_STATE[b.state].label} tone={BILL_STATE[b.state].tone} /> },
      {
        key: 'act',
        title: '',
        width: 196,
        render: (b) => (
          <View style={styles.rowActions}>
            {b.due > 0 ? <BizPill label="Record payment" tone="strong" onPress={() => openPay(b)} /> : <BizPill label="Payments" onPress={() => openPay(b)} />}
            {b.due > 0 && b.customer.phone ? <BizPill label="Remind" onPress={() => sendPaymentReminder(b)} /> : null}
          </View>
        ),
      },
    ],
    [openPay],
  );

  const stateChips =
    source === 'contracts'
      ? [
          { key: 'due', label: totals ? `All due ${totals.counts.due}` : 'All due' },
          { key: 'pending', label: totals ? `Not paid ${totals.counts.pending}` : 'Not paid' },
          { key: 'partial', label: totals ? `Part paid ${totals.counts.partial}` : 'Part paid' },
          { key: 'paid', label: totals ? `Paid ${totals.counts.paid}` : 'Paid' },
          { key: 'all', label: totals ? `All ${totals.counts.all}` : 'All' },
        ]
      : view === 'due'
      ? [
          { key: 'due', label: totals ? `All due ${totals.counts.due}` : 'All due' },
          { key: 'pending', label: totals ? `Not paid ${totals.counts.pending}` : 'Not paid' },
          { key: 'partial', label: totals ? `Part paid ${totals.counts.partial}` : 'Part paid' },
        ]
      : [
          { key: 'all', label: totals ? `All ${totals.counts.all}` : 'All' },
          { key: 'pending', label: totals ? `Not paid ${totals.counts.pending}` : 'Not paid' },
          { key: 'partial', label: totals ? `Part paid ${totals.counts.partial}` : 'Part paid' },
          { key: 'paid', label: totals ? `Paid ${totals.counts.paid}` : 'Paid' },
        ];

  const header = (
    <View style={styles.header}>
      <SegmentedTabs
        tabs={[
          { key: 'jobs', label: 'Job bills' },
          { key: 'contracts', label: 'AMC contracts' },
        ]}
        selected={source}
        onSelect={(k) => {
          setSource(k as 'jobs' | 'contracts');
          setStatus('due');
        }}
      />
      <View style={styles.gap} />
      {source === 'jobs' ? (
        <>
          <SegmentedTabs
            tabs={[
              { key: 'due', label: 'All due' },
              { key: 'range', label: 'Date range' },
            ]}
            selected={view}
            onSelect={(k) => setView(k as View_)}
          />
          <View style={styles.gap} />
        </>
      ) : null}
      {source === 'contracts' ? (
        <Text style={styles.hint}>Contract charges for the whole period, from the day each contract starts.</Text>
      ) : view === 'range' ? (
        <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} presets={DEFAULT_RANGE_PRESETS} />
      ) : (
        <Text style={styles.hint}>Every bill not fully paid as of today, oldest first.</Text>
      )}
      {otherDue && otherDue.due > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setSource(source === 'jobs' ? 'contracts' : 'jobs');
            setStatus('due');
          }}
          style={({ pressed }) => [styles.otherDue, pressed && styles.otherDuePressed]}
        >
          <Text style={styles.otherDueText}>
            Also {formatINR(otherDue.due)} due on {otherDue.bills}{' '}
            {source === 'jobs' ? (otherDue.bills === 1 ? 'AMC contract' : 'AMC contracts') : otherDue.bills === 1 ? 'job bill' : 'job bills'} ·{' '}
            <Text style={styles.otherDueLink}>View</Text>
          </Text>
        </Pressable>
      ) : null}
      {totals ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Outstanding', value: formatINR(totals.due), color: totals.due > 0 ? colors.error : colors.forest },
            { label: 'Paid', value: formatINR(totals.paid), color: colors.forest },
            { label: 'Total bill', value: formatINR(totals.total) },
            { label: 'Bills', value: totals.bills },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search customer name or phone" />
      <AdminFilterChips chips={stateChips} selected={effectiveStatus} onSelect={(k) => setStatus(k as OutstandingStatus)} />
    </View>
  );

  const filtered = Boolean(debouncedSearch) || (view === 'due' ? effectiveStatus !== 'due' : effectiveStatus !== 'all');

  return (
    <AdminListShell
      title="Payment outstanding"
      subtitle={totals ? `${formatINR(totals.due)} to collect · ${totals.bills} ${totals.bills === 1 ? 'bill' : 'bills'}` : 'Bills: total, paid and still due'}
      backFallback={adminRoutes.serviceDesk}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(b) => b.id}
        header={header}
        onRowPress={(b) => appPush(b.kind === 'contract' ? adminRoutes.contract(b.id) : adminRoutes.booking(b.id))}
        rowLabel={(b) => `${b.customer.name}, ${b.invoiceNumber}, outstanding ${formatINR(b.due)}. Open ${b.kind === 'contract' ? 'contract' : 'booking'}`}
        noun="bills"
        emptyTitle={filtered ? 'No bills match' : view === 'due' ? 'Nothing outstanding' : 'No bills in these dates'}
        emptyMessage={
          filtered
            ? 'Try another filter or search'
            : source === 'contracts'
              ? 'Every running contract is fully paid.'
              : view === 'due'
                ? 'Every completed job is fully paid.'
                : 'Pick other dates'
        }
        skeletonVariant="payroll"
        renderCard={(b) => (
          <BillCard bill={b} onPress={() => openPay(b)} footer={<BillActions bill={b} onRecord={() => openPay(b)} />} />
        )}
      />
      <RecordPaymentSheet
        target={paying}
        onClose={() => setPaying(null)}
        onSaved={() => {
          void list.refresh();
          void loadOther();
        }}
      />
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
  otherDue: { alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.amberBg, marginBottom: spacing.sm },
  otherDuePressed: { opacity: 0.85 },
  otherDueText: { fontFamily: fonts.bodySemi, fontSize: 12, color: colors.amberInk },
  otherDueLink: { fontFamily: fonts.bodyBold, textDecorationLine: 'underline' },
  gap: { height: spacing.sm },
  hint: { fontFamily: fonts.body, fontSize: 12.5, color: ui.textTertiary, marginBottom: spacing.xs },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
