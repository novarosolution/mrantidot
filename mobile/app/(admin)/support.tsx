import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import { BizCard, BizChoice, BizField, BizPill, BizSheet, TechnicianField, type TechPick } from '@/components/admin/business/BizKit';
import { formatDayKey } from '@/components/kit/format';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, spacing } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { callPhone } from '@/lib/contact';
import { haptic } from '@/lib/motion';
import { adminRoutes } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { SupportCall, SupportCategory, SupportCounts, SupportPage, SupportPriority, SupportStatus } from '@/types/amc';

const STATUS: Record<SupportStatus, { label: string; tone: BadgeTone }> = {
  open: { label: 'Open', tone: 'warning' },
  in_progress: { label: 'In progress', tone: 'info' },
  closed: { label: 'Closed', tone: 'success' },
};

const PRIORITY: Record<SupportPriority, string> = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
const CATEGORY: { key: SupportCategory; label: string }[] = [
  { key: 'complaint', label: 'Complaint' },
  { key: 're_treatment', label: 'Re-treatment' },
  { key: 'service_request', label: 'Service request' },
  { key: 'billing', label: 'Billing' },
  { key: 'other', label: 'Other' },
];

type Filter = 'active' | 'open' | 'in_progress' | 'closed';

type Form = {
  id?: string;
  clientName: string;
  clientPhone: string;
  address: string;
  issue: string;
  category: SupportCategory;
  priority: SupportPriority;
  status: SupportStatus;
  resolution: string;
  /** Who goes on the visit. `techChanged` keeps an older typed name unless the admin picks someone. */
  technician: TechPick | null;
  techChanged: boolean;
};

function blank(): Form {
  return { clientName: '', clientPhone: '', address: '', issue: '', category: 'complaint', priority: 'normal', status: 'open', resolution: '', technician: null, techChanged: false };
}

export default function SupportScreen() {
  const [status, setStatus] = useState<Filter>('active');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useMemo(() => ({ status, q: debouncedSearch.trim() || undefined }), [status, debouncedSearch]);

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<SupportPage>('/admin/amc/support', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      return { items: data.calls, meta: data, extra: data.counts };
    },
    [query],
  );

  const list = useAdminPagedList<SupportCall, SupportCounts>({
    fetchPage,
    deps: [query],
    keyOf: (c) => c.id,
    errorMessage: 'Could not load support calls',
  });
  useStaleFocusRefresh(() => list.refresh(), 20_000);
  const counts = list.extra;

  const openEdit = (c: SupportCall) =>
    setForm({
      id: c.id,
      clientName: c.clientName,
      clientPhone: c.clientPhone ?? '',
      address: c.address ?? '',
      issue: c.issue,
      category: c.category,
      priority: c.priority,
      status: c.status,
      resolution: c.resolution ?? '',
      technician: c.technicianId ? { id: c.technicianId, name: c.technicianName ?? 'Technician' } : null,
      techChanged: false,
    });

  const save = async () => {
    if (!form || busy) return;
    setBusy(true);
    try {
      const body = {
        clientName: form.clientName.trim(),
        clientPhone: form.clientPhone.trim() || undefined,
        address: form.address.trim() || undefined,
        issue: form.issue.trim(),
        category: form.category,
        priority: form.priority,
        status: form.status,
        resolution: form.resolution.trim() || undefined,
        ...(form.techChanged || !form.id ? { technicianId: form.technician?.id ?? '' } : {}),
      };
      if (form.id) await api.patch(`/admin/amc/support/${form.id}`, body, { skipErrorToast: true });
      else await api.post('/admin/amc/support', body, { skipErrorToast: true });
      haptic('success');
      Toast.show({ type: 'success', text1: form.id ? 'Call updated' : 'Call opened' });
      setForm(null);
      await list.refresh();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the call') });
    } finally {
      setBusy(false);
    }
  };

  const columns = useMemo<AdminTableColumn<SupportCall>[]>(
    () => [
      { key: 'client', title: 'Client', flex: 1.2, minWidth: 160, render: (c) => <TableTwoLine title={c.clientName} sub={c.clientPhone || c.code} /> },
      { key: 'issue', title: 'Issue', flex: 1.6, minWidth: 200, render: (c) => <TableText lines={2}>{c.issue}</TableText> },
      { key: 'tech', title: 'Technician', width: 140, render: (c) => <TableText muted={!c.technicianName}>{c.technicianName || 'Not set'}</TableText> },
      { key: 'opened', title: 'Opened', width: 110, render: (c) => <TableText muted>{formatDayKey(c.openedOn)}</TableText> },
      {
        key: 'status',
        title: 'Status',
        width: 120,
        render: (c) => <StatusBadge label={STATUS[c.status].label} tone={STATUS[c.status].tone} />,
      },
    ],
    [],
  );

  const header = (
    <View style={styles.header}>
      {counts ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Open', value: counts.active, color: counts.active ? colors.amberInk : undefined },
            { label: 'New', value: counts.open },
            { label: 'In progress', value: counts.in_progress },
            { label: 'Closed', value: counts.closed, color: colors.forest },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Name, phone or problem" />
      <AdminFilterChips
        chips={[
          { key: 'active', label: counts ? `Open ${counts.active}` : 'Open' },
          { key: 'in_progress', label: counts ? `In progress ${counts.in_progress}` : 'In progress' },
          { key: 'closed', label: counts ? `Closed ${counts.closed}` : 'Closed' },
          { key: 'open', label: counts ? `New ${counts.open}` : 'New' },
        ]}
        selected={status}
        onSelect={(k) => setStatus(k as Filter)}
      />
    </View>
  );

  return (
    <AdminListShell
      title="Support calls"
      subtitle={counts ? `${counts.active} open` : 'Complaints and re-treatment requests'}
      backFallback={adminRoutes.business}
      rightAction={<AdminAddButton label="New call" onPress={() => setForm(blank())} />}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(c) => c.id}
        header={header}
        onRowPress={openEdit}
        rowLabel={(c) => `${c.code}, ${c.clientName}, ${c.issue}`}
        noun="calls"
        emptyTitle={debouncedSearch || status !== 'active' ? 'No calls match' : 'No open support calls'}
        emptyMessage="Log a complaint or a re-treatment request so it does not get lost."
        emptyActionLabel="New call"
        onEmptyAction={() => setForm(blank())}
        renderCard={(c) => (
          <BizCard
            title={c.clientName}
            sub={`${c.code} · ${CATEGORY.find((x) => x.key === c.category)?.label ?? c.category}`}
            meta={[c.issue, c.technicianName ? `Technician: ${c.technicianName}` : ''].filter(Boolean).join('\n')}
            badge={c.priority === 'high' || c.priority === 'urgent' ? { label: PRIORITY[c.priority], tone: 'danger' } : STATUS[c.status]}
            onPress={() => openEdit(c)}
            footer={
              <View style={styles.actions}>
                <BizPill label={c.status === 'closed' ? 'View' : 'Update'} tone="strong" onPress={() => openEdit(c)} />
                {c.clientPhone ? <BizPill label="Call" onPress={() => callPhone(c.clientPhone!)} /> : null}
              </View>
            }
          />
        )}
      />
      <BizSheet
        visible={Boolean(form)}
        title={form?.id ? 'Update call' : 'New support call'}
        subtitle={form?.id ? 'Change the status, or write how it was closed.' : 'Who called, and what they need.'}
        onClose={() => setForm(null)}
        busy={busy}
        canSave={Boolean(form && form.clientName.trim().length > 1 && form.issue.trim().length >= 3)}
        saveLabel={form?.id ? 'Save' : 'Open call'}
        onSave={() => void save()}
      >
        {form ? (
          <>
            <BizField label="Client name" value={form.clientName} onChangeText={(t) => setForm({ ...form, clientName: t })} placeholder="Client or site name" autoCapitalize="words" maxLength={120} />
            <BizField label="Phone (optional)" value={form.clientPhone} onChangeText={(t) => setForm({ ...form, clientPhone: t })} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={15} />
            <BizField label="Address (optional)" value={form.address} onChangeText={(t) => setForm({ ...form, address: t })} placeholder="Where to visit" multiline maxLength={400} />
            <BizField label="Problem" value={form.issue} onChangeText={(t) => setForm({ ...form, issue: t })} placeholder="What they reported" multiline maxLength={1000} />
            <TechnicianField value={form.technician} onChange={(t) => setForm({ ...form, technician: t, techChanged: true })} />
            <BizChoice label="Type" options={CATEGORY} value={form.category} onChange={(k) => setForm({ ...form, category: k as SupportCategory })} />
            <BizChoice
              label="Priority"
              options={(Object.keys(PRIORITY) as SupportPriority[]).map((k) => ({ key: k, label: PRIORITY[k] }))}
              value={form.priority}
              onChange={(k) => setForm({ ...form, priority: k as SupportPriority })}
            />
            {form.id ? (
              <>
                <BizChoice
                  label="Status"
                  options={(Object.keys(STATUS) as SupportStatus[]).map((k) => ({ key: k, label: STATUS[k].label }))}
                  value={form.status}
                  onChange={(k) => setForm({ ...form, status: k as SupportStatus })}
                />
                <BizField label="How it was resolved (optional)" value={form.resolution} onChangeText={(t) => setForm({ ...form, resolution: t })} placeholder="What the technician did" multiline maxLength={1000} />
              </>
            ) : null}
          </>
        ) : null}
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
