import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import { BizPill } from '@/components/admin/business/BizKit';
import { BILL_STATE, BillCard } from '@/components/admin/business/OfficeKit';
import {
  DateRangePicker,
  DEFAULT_RANGE_PRESETS,
  formatDayKey,
  istTodayKey,
  resolveDateRange,
  type DateRangeValue,
} from '@/components/admin/DateRangePicker';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { SegmentedTabs } from '@/components/kit/SegmentedTabs';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { haptic } from '@/lib/motion';
import { adminRoutes, appPush } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { Bill, InvoiceKind, InvoicesPage, InvoiceTotals } from '@/types/office';

type When = 'today' | 'range';

export default function AdminInvoicesScreen() {
  const [kind, setKind] = useState<InvoiceKind>('gst');
  const [when, setWhen] = useState<When>('today');
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: 'thisMonth' });
  const range = when === 'today' ? { from: istTodayKey(), to: istTodayKey() } : resolveDateRange(rangeValue);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [gstRate, setGstRate] = useState(18);

  const query = useMemo(
    () => ({ kind, ...(range ? { from: range.from, to: range.to } : {}), q: debouncedSearch.trim() || undefined }),
    [kind, range?.from, range?.to, debouncedSearch],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<InvoicesPage>('/admin/office/invoices', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      setGstRate(data.seller.gstPercent);
      return { items: data.invoices, meta: data, extra: data.totals };
    },
    [query],
  );

  const list = useAdminPagedList<Bill, InvoiceTotals>({
    fetchPage,
    deps: [query],
    keyOf: (b) => b.id,
    errorMessage: 'Could not load invoices',
  });
  useStaleFocusRefresh(() => list.refresh(), 30_000);
  const totals = list.extra;

  const switchType = useCallback(
    async (b: Bill) => {
      const toGst = kind === 'non_gst';
      const newTotal = toGst ? Math.round(b.taxable * (1 + gstRate / 100)) : b.taxable;
      const yes = await confirmAsync({
        title: toGst ? 'Make this a GST bill?' : 'Make this a Non-GST bill?',
        message: toGst
          ? `${gstRate}% GST is added: the bill goes from ${formatINR(b.total)} to about ${formatINR(newTotal)}.`
          : `GST is taken off: the bill goes from ${formatINR(b.total)} to ${formatINR(newTotal)}. The change is saved in the order history.`,
        confirmLabel: toGst ? 'Make GST bill' : 'Make Non-GST bill',
      });
      if (!yes) return;
      try {
        await api.post(`/admin/office/invoices/${b.id}/bill-type`, { gst: toGst }, { skipErrorToast: true });
        haptic('success');
        Toast.show({ type: 'success', text1: toGst ? 'Now a GST bill' : 'Now a Non-GST bill', text2: `${b.invoiceNumber} moved to the other tab` });
        await list.refresh();
      } catch (err) {
        haptic('error');
        Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not change the bill type') });
      }
    },
    [kind, gstRate, list],
  );

  const columns = useMemo<AdminTableColumn<Bill>[]>(
    () => [
      {
        key: 'no',
        title: 'Invoice',
        width: 150,
        render: (b) => <TableTwoLine title={b.invoiceNumber} sub={formatDayKey(b.billDate, true)} />,
      },
      {
        key: 'customer',
        title: 'Customer',
        flex: 1.3,
        minWidth: 180,
        render: (b) => <TableTwoLine title={b.customer.name} sub={b.customer.phone} />,
      },
      { key: 'service', title: 'Service', flex: 1.1, minWidth: 150, render: (b) => <TableText muted>{b.serviceName}</TableText> },
      { key: 'taxable', title: kind === 'gst' ? 'Taxable' : 'Amount', width: 100, align: 'right', render: (b) => <TableText>{formatINR(b.taxable)}</TableText> },
      ...(kind === 'gst'
        ? [
            {
              key: 'gst',
              title: 'GST',
              width: 96,
              align: 'right' as const,
              render: (b: Bill) => <TableTwoLine align="right" strong={false} title={formatINR(b.gst)} sub={`${b.gstPercent}%`} />,
            },
          ]
        : []),
      { key: 'total', title: 'Total', width: 104, align: 'right', render: (b) => <TableText strong>{formatINR(b.total)}</TableText> },
      { key: 'pay', title: 'Payment', width: 100, render: (b) => <StatusBadge label={BILL_STATE[b.state].label} tone={BILL_STATE[b.state].tone} /> },
      {
        key: 'act',
        title: '',
        width: 150,
        render: (b) =>
          b.paid > 0 ? (
            <Text style={styles.locked}>Paid · type locked</Text>
          ) : (
            <BizPill label={kind === 'gst' ? 'Make Non-GST' : 'Make GST'} onPress={() => void switchType(b)} />
          ),
      },
    ],
    [kind, switchType],
  );

  const header = (
    <View style={styles.header}>
      <SegmentedTabs
        tabs={[
          { key: 'gst', label: 'GST invoices', count: totals?.counts.gst },
          { key: 'non_gst', label: 'Non-GST invoices', count: totals?.counts.non_gst },
        ]}
        selected={kind}
        onSelect={(k) => setKind(k as InvoiceKind)}
      />
      <View style={styles.gap} />
      <SegmentedTabs
        tabs={[
          { key: 'today', label: 'Today’s invoices' },
          { key: 'range', label: 'Date range' },
        ]}
        selected={when}
        onSelect={(k) => setWhen(k as When)}
      />
      <View style={styles.gap} />
      {when === 'range' ? <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} presets={DEFAULT_RANGE_PRESETS} /> : null}
      {totals ? (
        <AdminStatStrip
          flush
          items={
            kind === 'gst'
              ? [
                  { label: 'Invoices', value: totals.count },
                  { label: 'Taxable', value: formatINR(totals.taxable) },
                  { label: 'GST', value: formatINR(totals.gst), color: colors.amberInk },
                  { label: 'Total', value: formatINR(totals.total), color: colors.forest },
                ]
              : [
                  { label: 'Invoices', value: totals.count },
                  { label: 'Total', value: formatINR(totals.total), color: colors.forest },
                ]
          }
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search customer name or phone" />
      <Text style={styles.hint}>
        {kind === 'gst'
          ? 'Bills with GST added. Open one to download or share the invoice.'
          : 'Bills without GST. “Make GST” adds GST to an unpaid bill.'}
      </Text>
    </View>
  );

  return (
    <AdminListShell
      title="Invoice management"
      subtitle={totals ? `${totals.count} ${kind === 'gst' ? 'GST' : 'Non-GST'} ${totals.count === 1 ? 'invoice' : 'invoices'} · ${formatINR(totals.total)}` : 'GST and Non-GST bills'}
      backFallback={adminRoutes.serviceDesk}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(b) => b.id}
        header={header}
        onRowPress={(b) => appPush(adminRoutes.booking(b.id))}
        rowLabel={(b) => `Invoice ${b.invoiceNumber}, ${b.customer.name}, ${formatINR(b.total)}. Open booking`}
        noun="invoices"
        emptyTitle={debouncedSearch ? 'No invoices match' : when === 'today' ? 'No invoices found' : 'No invoices in these dates'}
        emptyMessage={debouncedSearch ? 'Try another search' : when === 'today' ? 'No invoices generated today' : 'Pick other dates'}
        skeletonVariant="payroll"
        renderCard={(b) => (
          <BillCard
            bill={b}
            onPress={() => appPush(adminRoutes.booking(b.id))}
            extraLine={kind === 'gst' ? `Taxable ${formatINR(b.taxable)} + GST ${b.gstPercent}% ${formatINR(b.gst)}` : 'Non-GST bill'}
            footer={
              b.paid > 0 ? undefined : (
                <BizPill label={kind === 'gst' ? 'Make Non-GST' : 'Make GST'} onPress={() => void switchType(b)} />
              )
            }
          />
        )}
      />
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
  gap: { height: spacing.sm },
  hint: { fontFamily: fonts.body, fontSize: 12, color: ui.textTertiary, marginBottom: spacing.sm },
  locked: { fontFamily: fonts.body, fontSize: 12, color: ui.textTertiary },
});
