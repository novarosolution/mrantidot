import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import { BizCard, BizChoice, BizDateField, BizField, BizPill, BizSheet, dueLabel, timeLabel } from '@/components/admin/business/BizKit';
import { DateRangePicker, DEFAULT_RANGE_PRESETS, istTodayKey, resolveDateRange, type DateRangeValue } from '@/components/admin/DateRangePicker';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { SegmentedTabs } from '@/components/kit/SegmentedTabs';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, spacing } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { callPhone } from '@/lib/contact';
import { haptic } from '@/lib/motion';
import { adminRoutes } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { Reminder, ReminderCounts, ReminderFilter, ReminderKind, ReminderState, RemindersPage } from '@/types/business';

const STATE_BADGE: Record<ReminderState, { label: string; tone: BadgeTone }> = {
  overdue: { label: 'Overdue', tone: 'danger' },
  today: { label: 'Today', tone: 'warning' },
  upcoming: { label: 'Upcoming', tone: 'sky' },
  done: { label: 'Done', tone: 'success' },
};

const KIND_LABELS: Record<ReminderKind, string> = { task: 'My task', service: 'Service follow-up' };

type Form = {
  kind: ReminderKind;
  title: string;
  dueDate: string;
  dueTime: string;
  customerName: string;
  customerPhone: string;
  serviceName: string;
  note: string;
};

function emptyForm(today: string): Form {
  return { kind: 'task', title: '', dueDate: today, dueTime: '', customerName: '', customerPhone: '', serviceName: '', note: '' };
}

function formOf(r: Reminder): Form {
  return {
    kind: r.kind,
    title: r.title,
    dueDate: r.dueDate,
    dueTime: r.dueTime ?? '',
    customerName: r.customerName ?? '',
    customerPhone: r.customerPhone ?? '',
    serviceName: r.serviceName ?? '',
    note: r.note ?? '',
  };
}

/** "10:30" / "9:5" / "1030" → "10:30"; '' when empty; null when it can't be read. */
function cleanTime(raw: string): string | null {
  const t = raw.trim();
  if (!t) return '';
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(t.replace(/\s/g, ''));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function whoFor(r: Reminder): string | undefined {
  if (r.kind !== 'service') return undefined;
  return [r.customerName, r.serviceName].filter(Boolean).join(' · ') || 'Service follow-up';
}

export default function AdminRemindersScreen() {
  const today = istTodayKey();
  // "Today" tab: what to do now (overdue + today + coming up). "Date range" tab: reminders due on chosen days.
  const [view, setView] = useState<'today' | 'range'>('today');
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: '7d' });
  const range = view === 'range' ? resolveDateRange(rangeValue) : null;
  const [filter, setFilter] = useState<ReminderFilter>('open');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<Form>(() => emptyForm(today));
  const [busy, setBusy] = useState(false);

  const query = useMemo(
    () => ({ filter, q: debouncedSearch.trim() || undefined, ...(range ? { from: range.from, to: range.to } : {}) }),
    [filter, debouncedSearch, range?.from, range?.to],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<RemindersPage>('/admin/business/reminders', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      return { items: data.reminders, meta: data, extra: data.counts };
    },
    [query],
  );

  const list = useAdminPagedList<Reminder, ReminderCounts>({
    fetchPage,
    deps: [query],
    keyOf: (r) => r.id,
    errorMessage: 'Could not load reminders',
  });
  useStaleFocusRefresh(() => list.refresh(), 30_000);
  const counts = list.extra;

  const openNew = useCallback(() => {
    setEditing(null);
    setForm(emptyForm(istTodayKey()));
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((r: Reminder) => {
    setEditing(r);
    setForm(formOf(r));
    setSheetOpen(true);
  }, []);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const time = cleanTime(form.dueTime);
  const phoneDigits = form.customerPhone.replace(/\D/g, '');
  const phoneOk = !form.customerPhone.trim() || (phoneDigits.length >= 10 && phoneDigits.length <= 13);
  const canSave = form.title.trim().length >= 2 && Boolean(form.dueDate) && time !== null && phoneOk;

  async function save() {
    if (!canSave || busy) return;
    setBusy(true);
    const service = form.kind === 'service';
    const payload = {
      kind: form.kind,
      title: form.title.trim(),
      dueDate: form.dueDate,
      dueTime: time ?? '',
      customerName: service ? form.customerName.trim() : '',
      customerPhone: service ? form.customerPhone.trim() : '',
      serviceName: service ? form.serviceName.trim() : '',
      note: form.note.trim(),
    };
    try {
      if (editing) await api.patch(`/admin/business/reminders/${editing.id}`, payload, { skipErrorToast: true });
      else await api.post('/admin/business/reminders', payload, { skipErrorToast: true });
      haptic('success');
      Toast.show({ type: 'success', text1: editing ? 'Reminder saved' : 'Reminder added', text2: `${payload.title} · ${dueLabel(payload.dueDate)}` });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the reminder') });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    const ok = await confirmAsync({
      title: 'Delete this reminder?',
      message: `“${editing.title}” is removed for good.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(`/admin/business/reminders/${editing.id}`, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: 'Reminder deleted' });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not delete the reminder') });
    } finally {
      setBusy(false);
    }
  }

  const toggleDone = useCallback(
    async (r: Reminder) => {
      try {
        await api.patch(`/admin/business/reminders/${r.id}`, { done: !r.done }, { skipErrorToast: true });
        haptic('success');
        Toast.show({ type: 'success', text1: r.done ? 'Reminder reopened' : 'Marked done', text2: r.title });
        await list.refresh();
      } catch (err) {
        Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not update the reminder') });
      }
    },
    [list],
  );

  const columns = useMemo<AdminTableColumn<Reminder>[]>(
    () => [
      {
        key: 'due',
        title: 'When',
        width: 140,
        render: (r) => <TableTwoLine title={dueLabel(r.dueDate, today)} sub={timeLabel(r.dueTime) || undefined} />,
      },
      { key: 'title', title: 'What to do', flex: 1.6, minWidth: 220, render: (r) => <TableTwoLine title={r.title} sub={r.note} /> },
      {
        key: 'for',
        title: 'For',
        flex: 1,
        minWidth: 160,
        render: (r) =>
          r.kind === 'service' ? (
            <TableTwoLine strong={false} title={whoFor(r) ?? ''} sub={r.customerPhone} />
          ) : (
            <TableText muted>My task</TableText>
          ),
      },
      { key: 'state', title: 'Status', width: 110, render: (r) => <StatusBadge {...STATE_BADGE[r.state]} /> },
      {
        key: 'actions',
        title: '',
        width: 190,
        render: (r) => (
          <View style={styles.actions}>
            <BizPill label={r.done ? 'Reopen' : 'Mark done'} tone={r.done ? 'default' : 'strong'} onPress={() => void toggleDone(r)} />
            {r.customerPhone ? <BizPill label="Call" onPress={() => callPhone(r.customerPhone!)} /> : null}
          </View>
        ),
      },
    ],
    [today, toggleDone],
  );

  const header = (
    <View style={styles.header}>
      <SegmentedTabs
        tabs={[
          { key: 'today', label: 'Today' },
          { key: 'range', label: 'Date range' },
        ]}
        selected={view}
        onSelect={(k) => {
          setView(k as 'today' | 'range');
          setFilter(k === 'range' ? 'all' : 'open');
        }}
      />
      <View style={styles.tabGap} />
      {view === 'range' ? <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} presets={DEFAULT_RANGE_PRESETS} allowFuture /> : null}
      {counts ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Overdue', value: counts.overdue, color: counts.overdue ? colors.error : undefined },
            { label: 'Today', value: counts.today, color: counts.today ? colors.amberInk : undefined },
            { label: 'Upcoming', value: counts.upcoming },
            { label: 'Done', value: counts.done, color: colors.forest },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search reminder, customer or service" />
      <AdminFilterChips
        chips={[
          { key: 'open', label: counts ? `To do ${counts.open}` : 'To do' },
          { key: 'overdue', label: counts ? `Overdue ${counts.overdue}` : 'Overdue' },
          { key: 'today', label: counts ? `Today ${counts.today}` : 'Today' },
          { key: 'upcoming', label: counts ? `Upcoming ${counts.upcoming}` : 'Upcoming' },
          { key: 'done', label: counts ? `Done ${counts.done}` : 'Done' },
          { key: 'all', label: counts ? `All ${counts.all}` : 'All' },
        ]}
        selected={filter}
        onSelect={(k) => setFilter(k as ReminderFilter)}
      />
    </View>
  );

  const filtered = filter !== (view === 'range' ? 'all' : 'open') || Boolean(debouncedSearch);

  return (
    <AdminListShell
      title="Reminders"
      subtitle={counts ? `${counts.today} today · ${counts.overdue} overdue` : 'Your tasks and service follow-ups'}
      rightAction={<AdminAddButton label="New reminder" onPress={openNew} />}
      backFallback={adminRoutes.business}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(r) => r.id}
        header={header}
        onRowPress={openEdit}
        rowLabel={(r) => `${r.title}, ${dueLabel(r.dueDate, today)}, ${STATE_BADGE[r.state].label}. Edit reminder`}
        noun="reminders"
        emptyTitle={filtered ? 'Nothing here' : 'Nothing to do'}
        emptyMessage={filtered ? 'Try another filter or search' : 'Add a reminder for a task or a customer’s next service'}
        emptyActionLabel={filtered ? undefined : 'New reminder'}
        onEmptyAction={filtered ? undefined : openNew}
        skeletonVariant="notification"
        renderCard={(r) => (
          <BizCard
            title={r.title}
            sub={whoFor(r)}
            meta={[`${dueLabel(r.dueDate, today)}${r.dueTime ? ` · ${timeLabel(r.dueTime)}` : ''}`, r.note].filter(Boolean).join(' · ')}
            badge={STATE_BADGE[r.state]}
            muted={r.done}
            onPress={() => openEdit(r)}
            accessibilityLabel={`${r.title}. Edit reminder`}
            footer={
              <>
                <BizPill label={r.done ? 'Reopen' : 'Mark done'} tone={r.done ? 'default' : 'strong'} onPress={() => void toggleDone(r)} />
                {r.customerPhone ? <BizPill label="Call" onPress={() => callPhone(r.customerPhone!)} /> : null}
              </>
            }
          />
        )}
      />

      <BizSheet
        visible={sheetOpen}
        title={editing ? 'Edit reminder' : 'New reminder'}
        subtitle={editing ? `Added by ${editing.createdBy.name}` : 'A task for you, or a customer’s next service'}
        onClose={() => setSheetOpen(false)}
        busy={busy}
        canSave={canSave}
        saveLabel={editing ? 'Save' : 'Add reminder'}
        onSave={() => void save()}
        onDelete={editing ? () => void remove() : undefined}
      >
        <BizChoice
          label="Type"
          options={(['task', 'service'] as ReminderKind[]).map((k) => ({ key: k, label: KIND_LABELS[k] }))}
          value={form.kind}
          onChange={(k) => set('kind', k as ReminderKind)}
        />
        <BizField
          label="What to do"
          value={form.title}
          onChangeText={(t) => set('title', t)}
          placeholder={form.kind === 'service' ? 'e.g. Call for 3-month repeat treatment' : 'e.g. Buy gel bait and spray'}
          maxLength={120}
        />
        {form.kind === 'service' ? (
          <>
            <BizField label="Customer name" value={form.customerName} onChangeText={(t) => set('customerName', t)} placeholder="Customer name" maxLength={80} autoCapitalize="words" />
            <BizField
              label="Customer mobile (optional)"
              value={form.customerPhone}
              onChangeText={(t) => set('customerPhone', t.replace(/[^\d+\s-]/g, ''))}
              placeholder="98765 43210"
              keyboardType="phone-pad"
              maxLength={20}
              hint={phoneOk ? undefined : 'Enter a 10-digit mobile number'}
            />
            <BizField label="Service" value={form.serviceName} onChangeText={(t) => set('serviceName', t)} placeholder="e.g. Termite treatment" maxLength={80} />
          </>
        ) : null}
        <BizDateField label="Date" value={form.dueDate} onChange={(k) => set('dueDate', k || istTodayKey())} past={30} future={365} />
        <BizField
          label="Time (optional)"
          value={form.dueTime}
          onChangeText={(t) => set('dueTime', t)}
          placeholder="e.g. 10:30 or 18:00"
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          hint={time === null ? 'Write the time like 10:30 (24-hour)' : time ? timeLabel(time) : undefined}
        />
        <BizField label="Note (optional)" value={form.note} onChangeText={(t) => set('note', t)} placeholder="Anything to remember" multiline maxLength={500} />
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  tabGap: { height: spacing.sm },
  header: { paddingTop: spacing.xs },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
