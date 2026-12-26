import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import { BizCard } from '@/components/admin/business/BizKit';
import { DateRangePicker, FILTER_RANGE_PRESETS, formatDayKey, resolveDateRange, type DateRangeValue } from '@/components/admin/DateRangePicker';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, spacing } from '@/constants/theme';
import { api, screenLoadConfig } from '@/lib/api';
import { adminRoutes, appPush } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { AuditReport, AuditsPage, AuditStatus } from '@/types/office';

const STATUS_BADGE: Record<AuditStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: 'Draft', tone: 'warning' },
  submitted: { label: 'Submitted', tone: 'success' },
};

/** "3 areas · 1 high · 2 medium" */
function findingsLine(a: AuditReport): string {
  const s = a.stats;
  const parts = [`${s.areas} ${s.areas === 1 ? 'area' : 'areas'}`];
  if (s.high) parts.push(`${s.high} high`);
  if (s.medium) parts.push(`${s.medium} medium`);
  if (s.low) parts.push(`${s.low} low`);
  if (s.photos) parts.push(`${s.photos} ${s.photos === 1 ? 'photo' : 'photos'}`);
  return parts.join(' · ');
}

export default function AdminAuditsScreen() {
  const [status, setStatus] = useState<'all' | AuditStatus>('all');
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: 'all' });
  const range = resolveDateRange(rangeValue);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);

  const query = useMemo(
    () => ({ status, ...(range ? { from: range.from, to: range.to } : {}), q: debouncedSearch.trim() || undefined }),
    [status, range?.from, range?.to, debouncedSearch],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<AuditsPage>('/admin/office/audits', { ...screenLoadConfig, params: { ...query, page, limit }, skipCache: true });
      return { items: data.audits, meta: data, extra: data.counts };
    },
    [query],
  );

  const list = useAdminPagedList<AuditReport, AuditsPage['counts']>({
    fetchPage,
    deps: [query],
    keyOf: (a) => a.id,
    errorMessage: 'Could not load audit reports',
  });
  useStaleFocusRefresh(() => list.refresh(), 20_000);
  const counts = list.extra;

  const openNew = useCallback(() => appPush(adminRoutes.auditEdit()), []);
  const open = useCallback((a: AuditReport) => appPush(adminRoutes.auditEdit(a.id)), []);

  const columns = useMemo<AdminTableColumn<AuditReport>[]>(
    () => [
      { key: 'no', title: 'Report', width: 110, render: (a) => <TableTwoLine title={a.code} sub={formatDayKey(a.date, true)} /> },
      { key: 'client', title: 'Client / site', flex: 1.4, minWidth: 200, render: (a) => <TableTwoLine title={a.clientName} sub={a.siteName} /> },
      { key: 'address', title: 'Site address', flex: 1.3, minWidth: 180, render: (a) => <TableText muted lines={2}>{a.siteAddress}</TableText> },
      { key: 'tech', title: 'Technician', width: 140, render: (a) => <TableTwoLine strong={false} title={a.technicianName} sub={a.serviceName} /> },
      {
        key: 'findings',
        title: 'Findings',
        width: 170,
        render: (a) => <TableText color={a.stats.high ? colors.error : undefined}>{findingsLine(a)}</TableText>,
      },
      { key: 'status', title: 'Status', width: 104, render: (a) => <StatusBadge label={STATUS_BADGE[a.status].label} tone={STATUS_BADGE[a.status].tone} /> },
    ],
    [],
  );

  const header = (
    <View style={styles.header}>
      {counts ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Audit reports', value: counts.all },
            { label: 'Submitted', value: counts.submitted, color: colors.forest },
            { label: 'Drafts', value: counts.draft, color: counts.draft ? colors.amberInk : undefined },
          ]}
        />
      ) : null}
      <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} presets={FILTER_RANGE_PRESETS} caption={false} />
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search client, site, technician or report no." />
      <AdminFilterChips
        chips={[
          { key: 'all', label: counts ? `All ${counts.all}` : 'All' },
          { key: 'submitted', label: counts ? `Submitted ${counts.submitted}` : 'Submitted' },
          { key: 'draft', label: counts ? `Drafts ${counts.draft}` : 'Drafts' },
        ]}
        selected={status}
        onSelect={(k) => setStatus(k as 'all' | AuditStatus)}
      />
    </View>
  );

  const filtered = status !== 'all' || Boolean(debouncedSearch) || Boolean(range);

  return (
    <AdminListShell
      title="Audit reports"
      subtitle={counts ? `${counts.submitted} submitted · ${counts.draft} drafts` : 'Site inspection reports for clients'}
      rightAction={<AdminAddButton label="New audit report" onPress={openNew} />}
      backFallback={adminRoutes.serviceDesk}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(a) => a.id}
        header={header}
        onRowPress={open}
        rowLabel={(a) => `${a.code}, ${a.clientName}, ${a.siteName}, ${STATUS_BADGE[a.status].label}. Open report`}
        noun="reports"
        emptyTitle={filtered ? 'No reports match' : 'No audit reports yet'}
        emptyMessage={filtered ? 'Try another filter or search' : 'Create a report after inspecting a client’s site: areas checked, pests found, treatment and photos.'}
        emptyActionLabel={filtered ? undefined : 'New audit report'}
        onEmptyAction={filtered ? undefined : openNew}
        skeletonVariant="payroll"
        renderCard={(a) => (
          <BizCard
            title={`${a.clientName} · ${a.siteName}`}
            sub={`${a.code} · ${formatDayKey(a.date, true)} · ${a.technicianName}`}
            meta={findingsLine(a)}
            badge={STATUS_BADGE[a.status]}
            onPress={() => open(a)}
            accessibilityLabel={`${a.code}, ${a.clientName}. Open report`}
          />
        )}
      />
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
});
