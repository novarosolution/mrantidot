import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import {
  BizCard,
  BizChoice,
  BizDateField,
  BizField,
  BizPill,
  BizSheet,
  INQUIRY_SOURCE_LABELS,
  INQUIRY_STATUS_LABELS,
  INQUIRY_STATUS_TONES,
  SuggestionChips,
  dueLabel,
} from '@/components/admin/business/BizKit';
import { formatDayKey, istTodayKey } from '@/components/admin/DateRangePicker';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { callPhone, openWhatsApp } from '@/lib/contact';
import { haptic } from '@/lib/motion';
import { adminRoutes } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { Inquiry, InquiryCounts, InquirySource, InquiryStatus, InquiriesPage } from '@/types/business';

type Filter = 'all' | 'due' | InquiryStatus;

const SOURCES = Object.keys(INQUIRY_SOURCE_LABELS) as InquirySource[];
const STATUSES = Object.keys(INQUIRY_STATUS_LABELS) as InquiryStatus[];

type Form = {
  name: string;
  phone: string;
  service: string;
  city: string;
  source: InquirySource;
  status: InquiryStatus;
  followUpDate: string;
  note: string;
};

const EMPTY: Form = { name: '', phone: '', service: '', city: '', source: 'call', status: 'new', followUpDate: '', note: '' };

function formOf(i: Inquiry): Form {
  return {
    name: i.name,
    phone: i.phone,
    service: i.service ?? '',
    city: i.city ?? '',
    source: i.source,
    status: i.status,
    followUpDate: i.followUpDate ?? '',
    note: i.note ?? '',
  };
}

function followText(i: Inquiry, today: string): string | undefined {
  if (!i.followUpDate || i.status === 'converted' || i.status === 'lost') return undefined;
  return `Call back: ${dueLabel(i.followUpDate, today)}`;
}

export default function AdminInquiriesScreen() {
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [editing, setEditing] = useState<Inquiry | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [serviceNames, setServiceNames] = useState<string[]>([]);
  const today = istTodayKey();

  useEffect(() => {
    api
      .get<{ services: { name: string; active?: boolean }[] }>('/services', screenLoadConfig)
      .then(({ data }) => setServiceNames(data.services.filter((s) => s.active !== false).map((s) => s.name)))
      .catch(() => setServiceNames([]));
  }, []);

  const query = useMemo(() => ({ status: filter, q: debouncedSearch.trim() || undefined }), [filter, debouncedSearch]);

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<InquiriesPage>('/admin/business/inquiries', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      return { items: data.inquiries, meta: data, extra: data.counts };
    },
    [query],
  );

  const list = useAdminPagedList<Inquiry, InquiryCounts>({
    fetchPage,
    deps: [query],
    keyOf: (i) => i.id,
    errorMessage: 'Could not load inquiries',
  });
  useStaleFocusRefresh(() => list.refresh(), 30_000);
  const counts = list.extra;

  const openNew = useCallback(() => {
    setEditing(null);
    setForm(EMPTY);
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((i: Inquiry) => {
    setEditing(i);
    setForm(formOf(i));
    setSheetOpen(true);
  }, []);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const phoneDigits = form.phone.replace(/\D/g, '');
  const canSave = form.name.trim().length >= 2 && phoneDigits.length >= 10 && phoneDigits.length <= 13;

  async function save() {
    if (!canSave || busy) return;
    setBusy(true);
    const payload = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      service: form.service.trim(),
      city: form.city.trim(),
      source: form.source,
      status: form.status,
      followUpDate: form.followUpDate,
      note: form.note.trim(),
    };
    try {
      if (editing) await api.patch(`/admin/business/inquiries/${editing.id}`, payload, { skipErrorToast: true });
      else await api.post('/admin/business/inquiries', payload, { skipErrorToast: true });
      haptic('success');
      Toast.show({ type: 'success', text1: editing ? 'Inquiry saved' : 'Inquiry added', text2: payload.name });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the inquiry') });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    const ok = await confirmAsync({
      title: `Delete the inquiry from ${editing.name}?`,
      message: 'It is removed for good.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(`/admin/business/inquiries/${editing.id}`, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: 'Inquiry deleted' });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not delete the inquiry') });
    } finally {
      setBusy(false);
    }
  }

  const setStatus = useCallback(
    async (i: Inquiry, status: InquiryStatus) => {
      try {
        await api.patch(`/admin/business/inquiries/${i.id}`, { status }, { skipErrorToast: true });
        haptic('success');
        Toast.show({ type: 'success', text1: `${i.name}: ${INQUIRY_STATUS_LABELS[status]}` });
        await list.refresh();
      } catch (err) {
        Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not update the inquiry') });
      }
    },
    [list],
  );

  const columns = useMemo<AdminTableColumn<Inquiry>[]>(
    () => [
      { key: 'name', title: 'Name', flex: 1.3, minWidth: 180, render: (i) => <TableTwoLine title={i.name} sub={i.phone} /> },
      {
        key: 'service',
        title: 'Service',
        flex: 1.2,
        minWidth: 160,
        render: (i) => <TableTwoLine strong={false} title={i.service || '—'} sub={i.city} />,
      },
      { key: 'source', title: 'From', width: 120, render: (i) => <TableText muted>{i.sourceLabel}</TableText> },
      {
        key: 'follow',
        title: 'Call back',
        width: 130,
        render: (i) =>
          i.followUpDate && (i.status === 'new' || i.status === 'follow_up') ? (
            <Text style={[styles.follow, i.followUpDue && styles.followDue]}>{dueLabel(i.followUpDate, today)}</Text>
          ) : (
            <TableText muted>—</TableText>
          ),
      },
      {
        key: 'status',
        title: 'Status',
        width: 120,
        render: (i) => <StatusBadge label={INQUIRY_STATUS_LABELS[i.status]} tone={INQUIRY_STATUS_TONES[i.status]} />,
      },
      {
        key: 'added',
        title: 'Added',
        width: 110,
        render: (i) => <TableText muted>{i.createdAt ? formatDayKey(i.createdAt.slice(0, 10)) : '—'}</TableText>,
      },
      {
        key: 'actions',
        title: '',
        width: 230,
        render: (i) => (
          <View style={styles.actions}>
            <BizPill label="Call" onPress={() => callPhone(i.phone)} />
            <BizPill label="WhatsApp" onPress={() => openWhatsApp(i.phone)} />
            {i.status === 'new' || i.status === 'follow_up' ? (
              <BizPill label="Booked" tone="strong" onPress={() => void setStatus(i, 'converted')} />
            ) : null}
          </View>
        ),
      },
    ],
    [today, setStatus],
  );

  const header = (
    <View style={styles.header}>
      {counts ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Open', value: counts.new + counts.follow_up, color: colors.forest },
            { label: 'Call back due', value: counts.due, color: counts.due ? colors.error : undefined },
            { label: 'Booked', value: counts.converted },
            { label: 'Lost', value: counts.lost, color: colors.muted },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search name, phone, service or city" />
      <AdminFilterChips
        chips={[
          { key: 'all', label: counts ? `All ${counts.all}` : 'All' },
          { key: 'due', label: counts ? `Call back due ${counts.due}` : 'Call back due' },
          { key: 'new', label: counts ? `New ${counts.new}` : 'New' },
          { key: 'follow_up', label: counts ? `Follow up ${counts.follow_up}` : 'Follow up' },
          { key: 'converted', label: counts ? `Booked ${counts.converted}` : 'Booked' },
          { key: 'lost', label: counts ? `Lost ${counts.lost}` : 'Lost' },
        ]}
        selected={filter}
        onSelect={(k) => setFilter(k as Filter)}
      />
      <Text style={styles.hint}>
        Calls, WhatsApp and walk-ins you note down. Website contact-form messages stay in Website → Messages.
      </Text>
    </View>
  );

  const filtered = filter !== 'all' || Boolean(debouncedSearch);
  const serviceSuggestions = serviceNames
    .filter((n) => !form.service || n.toLowerCase().includes(form.service.trim().toLowerCase()))
    .filter((n) => n !== form.service)
    .slice(0, 8);

  return (
    <AdminListShell
      title="Inquiries"
      subtitle={counts ? `${counts.new + counts.follow_up} open · ${counts.due} to call back` : 'New enquiries and follow-ups'}
      rightAction={<AdminAddButton label="New inquiry" onPress={openNew} />}
      backFallback={adminRoutes.business}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(i) => i.id}
        header={header}
        onRowPress={openEdit}
        rowLabel={(i) => `${i.name}, ${i.service ?? 'no service'}, ${INQUIRY_STATUS_LABELS[i.status]}. Edit inquiry`}
        noun="inquiries"
        emptyTitle={filtered ? 'No inquiries match' : 'No inquiries yet'}
        emptyMessage={filtered ? 'Try another filter or search' : 'Note down a call, WhatsApp or walk-in so you can follow it up'}
        emptyActionLabel={filtered ? undefined : 'New inquiry'}
        onEmptyAction={filtered ? undefined : openNew}
        skeletonVariant="person"
        renderCard={(i) => (
          <BizCard
            title={i.name}
            sub={[i.service, i.city].filter(Boolean).join(' · ') || undefined}
            meta={[i.phone, i.sourceLabel, followText(i, today)].filter(Boolean).join(' · ')}
            badge={{ label: INQUIRY_STATUS_LABELS[i.status], tone: i.followUpDue ? 'danger' : INQUIRY_STATUS_TONES[i.status] }}
            onPress={() => openEdit(i)}
            accessibilityLabel={`${i.name}. Edit inquiry`}
            footer={
              <>
                <BizPill label="Call" onPress={() => callPhone(i.phone)} />
                <BizPill label="WhatsApp" onPress={() => openWhatsApp(i.phone)} />
                {i.status === 'new' || i.status === 'follow_up' ? (
                  <BizPill label="Mark booked" tone="strong" onPress={() => void setStatus(i, 'converted')} />
                ) : null}
              </>
            }
          />
        )}
      />

      <BizSheet
        visible={sheetOpen}
        title={editing ? 'Edit inquiry' : 'New inquiry'}
        subtitle={editing ? `Added by ${editing.createdBy.name}` : 'Who asked, for what, and when to call back'}
        onClose={() => setSheetOpen(false)}
        busy={busy}
        canSave={canSave}
        saveLabel={editing ? 'Save' : 'Add inquiry'}
        onSave={() => void save()}
        onDelete={editing ? () => void remove() : undefined}
      >
        <BizField label="Name" value={form.name} onChangeText={(t) => set('name', t)} placeholder="Customer name" maxLength={80} autoCapitalize="words" />
        <BizField
          label="Mobile number"
          value={form.phone}
          onChangeText={(t) => set('phone', t.replace(/[^\d+\s-]/g, ''))}
          placeholder="98765 43210"
          keyboardType="phone-pad"
          maxLength={20}
        />
        <BizField label="Service asked for" value={form.service} onChangeText={(t) => set('service', t)} placeholder="e.g. General Pest Control" maxLength={80} />
        <SuggestionChips items={serviceSuggestions} onPick={(v) => set('service', v)} />
        <BizField label="City / area (optional)" value={form.city} onChangeText={(t) => set('city', t)} placeholder="e.g. Navrangpura" maxLength={60} autoCapitalize="words" />
        <BizChoice
          label="Came from"
          options={SOURCES.map((s) => ({ key: s, label: INQUIRY_SOURCE_LABELS[s] }))}
          value={form.source}
          onChange={(k) => set('source', k as InquirySource)}
        />
        <BizChoice
          label="Status"
          options={STATUSES.map((s) => ({ key: s, label: INQUIRY_STATUS_LABELS[s] }))}
          value={form.status}
          onChange={(k) => set('status', k as InquiryStatus)}
        />
        <BizDateField
          label="Call back on (optional)"
          value={form.followUpDate}
          onChange={(k) => setForm((f) => ({ ...f, followUpDate: k, status: k && f.status === 'new' ? 'follow_up' : f.status }))}
          past={30}
          future={365}
          optional
        />
        <BizField
          label="Note (optional)"
          value={form.note}
          onChangeText={(t) => set('note', t)}
          placeholder="e.g. 2 BHK, cockroach problem in kitchen, wants Sunday visit"
          multiline
          maxLength={500}
        />
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
  hint: { fontFamily: fonts.body, fontSize: 12, color: ui.textTertiary, marginBottom: spacing.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  follow: { fontFamily: fonts.bodySemi, fontSize: 13, color: ui.text },
  followDue: { color: colors.error },
});
