import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BadgeCheck, CircleX, MapPin, UserRound } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { AdminDataTable, TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { BizChoice, BizDateField, BizField, BizPill, BizSheet, SuggestionChips } from '@/components/admin/business/BizKit';
import { addDaysKey, formatDayKey, istTodayKey } from '@/components/admin/DateRangePicker';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { ListEmptyRetry } from '@/components/ui/ListEmptyRetry';
import { SheetModal } from '@/components/ui/SheetModal';
import { Spinner } from '@/components/ui/Spinner';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { callPhone, openExternalUrl } from '@/lib/contact';
import { haptic } from '@/lib/motion';
import { adminRoutes, appPush } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import { useWideWebLayout } from '@/lib/webAdmin';
import type { AttendanceStatus, Employee, EmployeesResponse, StaffMonth, TechnicianTracking } from '@/types/office';

const ATT: Record<AttendanceStatus, { label: string; short: string; tone: BadgeTone }> = {
  present: { label: 'Present', short: 'YES', tone: 'success' },
  half_day: { label: 'Half day', short: 'HALF', tone: 'sky' },
  absent: { label: 'Absent', short: 'NO', tone: 'danger' },
  leave: { label: 'On leave', short: 'LEAVE', tone: 'info' },
  not_marked: { label: 'Not marked', short: 'Not set', tone: 'neutral' },
};
const MARKS: Exclude<AttendanceStatus, 'not_marked'>[] = ['present', 'half_day', 'absent', 'leave'];

function time(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}

function attLine(e: Employee): string {
  const a = e.attendance;
  const inT = a.inTime ?? time(a.inAt);
  const outT = a.outTime ?? time(a.outAt);
  return [inT && `In ${inT}`, outT && `Out ${outT}`].filter(Boolean).join(' · ');
}

function mapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

type StaffForm = { name: string; designation: string; phone: string; email: string; joinedOn: string; salary: string; address: string; note: string; active: boolean };

function emptyStaff(): StaffForm {
  return { name: '', designation: '', phone: '', email: '', joinedOn: '', salary: '', address: '', note: '', active: true };
}

function staffForm(e: Employee): StaffForm {
  return {
    name: e.name,
    designation: e.designation,
    phone: e.phone ?? '',
    email: e.email ?? '',
    joinedOn: e.joinedOn ?? '',
    salary: e.salary != null ? String(e.salary) : '',
    address: e.address ?? '',
    note: e.note ?? '',
    active: e.active,
  };
}

export default function AdminEmployeesScreen() {
  const wide = useWideWebLayout();
  const today = istTodayKey();
  const [date, setDate] = useState(today);
  const [type, setType] = useState<'all' | 'technician' | 'staff'>('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [data, setData] = useState<EmployeesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [staffOpen, setStaffOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<StaffForm>(emptyStaff);
  const [busy, setBusy] = useState(false);

  const [attFor, setAttFor] = useState<Employee | null>(null);
  const [trackFor, setTrackFor] = useState<Employee | null>(null);

  const load = useCallback(async () => {
    try {
      const { data: res } = await api.get<EmployeesResponse>('/admin/office/employees', {
        ...screenLoadConfig,
        params: { type, date, q: debouncedSearch.trim() || undefined },
        skipCache: true,
      });
      setData(res);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load employees'));
    }
  }, [type, date, debouncedSearch]);

  useEffect(() => {
    void load();
  }, [load]);
  useStaleFocusRefresh(() => load(), 20_000);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const openNew = () => {
    setEditing(null);
    setForm(emptyStaff());
    setStaffOpen(true);
  };
  const openEdit = (e: Employee) => {
    if (e.kind === 'technician') {
      appPush(adminRoutes.technician(e.id));
      return;
    }
    setEditing(e);
    setForm(staffForm(e));
    setStaffOpen(true);
  };
  const set = <K extends keyof StaffForm>(k: K, v: StaffForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const phoneDigits = form.phone.replace(/\D/g, '');
  const phoneOk = !form.phone.trim() || (phoneDigits.length >= 10 && phoneDigits.length <= 13);
  const salary = form.salary.trim() ? Math.round(Number(form.salary.replace(/[,\s₹]/g, ''))) : null;
  const salaryOk = salary === null || (Number.isFinite(salary) && salary >= 0);
  const canSave = form.name.trim().length >= 2 && form.designation.trim().length >= 2 && phoneOk && salaryOk;

  async function saveStaff() {
    if (!canSave || busy) return;
    setBusy(true);
    const payload = {
      name: form.name.trim(),
      designation: form.designation.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      joinedOn: form.joinedOn || '',
      salary: salary ?? '',
      address: form.address.trim(),
      note: form.note.trim(),
      active: form.active,
    };
    try {
      if (editing) await api.patch(`/admin/office/staff/${editing.id}`, payload, { skipErrorToast: true });
      else await api.post('/admin/office/staff', payload, { skipErrorToast: true });
      haptic('success');
      Toast.show({ type: 'success', text1: editing ? 'Employee saved' : `${payload.name} added`, text2: payload.designation });
      setStaffOpen(false);
      await load();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the employee') });
    } finally {
      setBusy(false);
    }
  }

  async function removeStaff() {
    if (!editing) return;
    const yes = await confirmAsync({
      title: `Remove ${editing.name}?`,
      message: 'Their profile and attendance are deleted. To keep the history, switch them to “Left” instead.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!yes) return;
    setBusy(true);
    try {
      await api.delete(`/admin/office/staff/${editing.id}`, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: `${editing.name} removed` });
      setStaffOpen(false);
      await load();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not remove the employee') });
    } finally {
      setBusy(false);
    }
  }

  const mark = useCallback(
    async (e: Employee, status: Exclude<AttendanceStatus, 'not_marked'>) => {
      try {
        await api.put(`/admin/office/staff/${e.id}/attendance`, { date, status }, { skipErrorToast: true });
        haptic('success');
        Toast.show({ type: 'success', text1: `${e.name}: ${ATT[status].label}`, text2: formatDayKey(date, true) });
        await load();
      } catch (err) {
        Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not mark attendance') });
      }
    },
    [date, load],
  );

  const actions = (e: Employee) => (
    <>
      {e.kind === 'staff' && e.active && e.attendance.status === 'not_marked' ? (
        <>
          <BizPill label="Present" tone="strong" onPress={() => void mark(e, 'present')} />
          <BizPill label="Absent" onPress={() => void mark(e, 'absent')} />
        </>
      ) : null}
      <BizPill label="View attendance" onPress={() => (e.kind === 'technician' ? appPush(adminRoutes.technician(e.id)) : setAttFor(e))} />
      {e.kind === 'technician' ? <BizPill label="Tracking" onPress={() => setTrackFor(e)} /> : null}
      {e.phone ? <BizPill label="Call" onPress={() => callPhone(e.phone!)} /> : null}
    </>
  );

  const columns = useMemo<AdminTableColumn<Employee>[]>(
    () => [
      { key: 'id', title: 'ID', width: 78, render: (e) => <TableText mono>{e.code}</TableText> },
      { key: 'name', title: 'Employee', flex: 1.3, minWidth: 190, render: (e) => <TableTwoLine title={e.name} sub={e.phone || e.email} /> },
      {
        key: 'designation',
        title: 'Designation',
        width: 150,
        render: (e) => <TableTwoLine strong={false} title={e.designation} sub={e.active ? (e.kind === 'technician' ? e.city : undefined) : 'Left / disabled'} />,
      },
      {
        key: 'status',
        title: date === today ? 'Present today' : `Present ${formatDayKey(date)}`,
        width: 150,
        render: (e) => (
          <View style={styles.statusCell}>
            <StatusBadge label={ATT[e.attendance.status].label} tone={ATT[e.attendance.status].tone} />
            {attLine(e) ? <Text style={styles.small}>{attLine(e)}</Text> : null}
          </View>
        ),
      },
      {
        key: 'jobs',
        title: 'Jobs today',
        width: 96,
        align: 'right',
        render: (e) => (e.kind === 'technician' ? <TableTwoLine align="right" title={String(e.todayJobs ?? 0)} sub={e.liveJobs ? `${e.liveJobs} live` : undefined} /> : <TableText muted>—</TableText>),
      },
      {
        key: 'act',
        title: 'Quick actions',
        flex: 1.6,
        minWidth: 260,
        render: (e) => <View style={styles.rowActions}>{actions(e)}</View>,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [date, today, mark],
  );

  const counts = data?.counts;
  const rows = data?.employees ?? [];

  const header = (
    <View>
      {counts ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Employees', value: counts.all },
            { label: date === today ? 'Present today' : 'Present', value: counts.present, color: colors.forest },
            { label: 'Absent / leave', value: counts.absent + counts.leave, color: counts.absent ? colors.error : undefined },
            { label: 'Not marked', value: counts.notMarked, color: counts.notMarked ? colors.amberInk : undefined },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search name, phone or designation" />
      <AdminFilterChips
        chips={[
          { key: 'all', label: counts ? `All ${counts.all}` : 'All' },
          { key: 'technician', label: counts ? `Technicians ${counts.technician}` : 'Technicians' },
          { key: 'staff', label: counts ? `Office staff ${counts.staff}` : 'Office staff' },
        ]}
        selected={type}
        onSelect={(k) => setType(k as typeof type)}
      />
      <AdminFilterChips
        chips={[
          { key: today, label: 'Today' },
          { key: addDaysKey(today, -1), label: 'Yesterday' },
          { key: addDaysKey(today, -2), label: formatDayKey(addDaysKey(today, -2)) },
        ]}
        selected={date}
        onSelect={(k) => setDate(k)}
      />
    </View>
  );

  return (
    <AdminListShell
      title="Employee directory"
      subtitle={counts ? `${counts.all} employees · ${counts.present} present ${date === today ? 'today' : formatDayKey(date)}` : 'Technicians and office staff'}
      rightAction={<AdminAddButton label="Add employee" onPress={openNew} />}
      backFallback={adminRoutes.team}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
        keyboardShouldPersistTaps="handled"
      >
        {header}
        {!data ? (
          error ? (
            <ListEmptyRetry message={error} onRetry={() => void load()} />
          ) : (
            <View style={styles.loading}>
              <Spinner />
            </View>
          )
        ) : rows.length === 0 ? (
          <View style={styles.empty}>
            <UserRound size={28} color={ui.textTertiary} />
            <Text style={styles.emptyTitle}>{debouncedSearch ? 'No one matches' : 'No employees yet'}</Text>
            <Text style={styles.emptySub}>Add office staff (customer care, accounts, supervisor). Technicians show up here on their own.</Text>
          </View>
        ) : wide ? (
          <AdminDataTable columns={columns} rows={rows} keyExtractor={(e) => `${e.kind}-${e.id}`} onRowPress={openEdit} rowLabel={(e) => `${e.name}, ${e.designation}. Open`} />
        ) : (
          rows.map((e) => (
            <View key={`${e.kind}-${e.id}`} style={[styles.card, e.attendance.status === 'present' || e.attendance.status === 'half_day' ? styles.cardYes : e.attendance.status === 'absent' ? styles.cardNo : undefined]}>
              <Pressable onPress={() => openEdit(e)} style={({ pressed }) => [styles.cardHead, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${e.name}, ${e.designation}`}>
                <View style={styles.avatar}>
                  <UserRound size={22} color={colors.amberInk} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.name} numberOfLines={2}>
                    {e.name}
                  </Text>
                  <Text style={styles.idPill}>ID: {e.code}</Text>
                </View>
                <View style={[styles.yesNo, e.attendance.status === 'present' || e.attendance.status === 'half_day' ? styles.yes : e.attendance.status === 'absent' ? styles.no : styles.open]}>
                  {e.attendance.status === 'present' || e.attendance.status === 'half_day' ? (
                    <BadgeCheck size={14} color={colors.forest} />
                  ) : e.attendance.status === 'absent' ? (
                    <CircleX size={14} color={colors.error} />
                  ) : null}
                  <Text
                    style={[
                      styles.yesNoText,
                      {
                        color:
                          e.attendance.status === 'present' || e.attendance.status === 'half_day'
                            ? colors.forest
                            : e.attendance.status === 'absent'
                              ? colors.error
                              : ui.textSecondary,
                      },
                    ]}
                  >
                    {ATT[e.attendance.status].short}
                  </Text>
                </View>
              </Pressable>
              <Text style={styles.section}>Employee details</Text>
              <View style={styles.detail}>
                <Text style={styles.detailLabel}>Designation:</Text>
                <Text style={styles.detailValue}>{e.designation}</Text>
              </View>
              <View style={styles.detailPlain}>
                <Text style={styles.detailLabel}>Status:</Text>
                <Text style={styles.detailStrong}>
                  {ATT[e.attendance.status].label}
                  {attLine(e) ? ` · ${attLine(e)}` : ''}
                  {!e.active ? ' · left' : ''}
                </Text>
              </View>
              {e.kind === 'technician' && (e.todayJobs ?? 0) > 0 ? (
                <Text style={styles.small}>
                  {e.todayJobs} {e.todayJobs === 1 ? 'job' : 'jobs'} today{e.liveJobs ? ` · ${e.liveJobs} live now` : ''}
                </Text>
              ) : null}
              <Text style={styles.section}>Quick actions</Text>
              <View style={styles.rowActions}>{actions(e)}</View>
            </View>
          ))
        )}
      </ScrollView>

      <BizSheet
        visible={staffOpen}
        title={editing ? `Edit ${editing.name}` : 'Add employee'}
        subtitle={editing ? `ID ${editing.code}` : 'Office staff: customer care, accounts, supervisor… (technicians are added under Users)'}
        onClose={() => setStaffOpen(false)}
        busy={busy}
        canSave={canSave}
        saveLabel={editing ? 'Save' : 'Add employee'}
        onSave={() => void saveStaff()}
        onDelete={editing ? () => void removeStaff() : undefined}
      >
        <BizField label="Name *" value={form.name} onChangeText={(t) => set('name', t)} placeholder="Full name" maxLength={80} autoCapitalize="words" />
        <BizField label="Designation *" value={form.designation} onChangeText={(t) => set('designation', t)} placeholder="e.g. Customer Care" maxLength={60} autoCapitalize="words" />
        <SuggestionChips items={(data?.designations ?? ['Administrator', 'Customer Care', 'Supervisor', 'Accountant']).filter((d) => d !== 'Technician' && d !== form.designation)} onPick={(v) => set('designation', v)} />
        <BizField label="Mobile" value={form.phone} onChangeText={(t) => set('phone', t.replace(/[^\d+\s-]/g, ''))} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={16} hint={phoneOk ? undefined : 'Enter a valid mobile number'} />
        <BizField label="Email (optional)" value={form.email} onChangeText={(t) => set('email', t)} placeholder="name@example.com" keyboardType="email-address" autoCapitalize="none" maxLength={120} />
        <BizDateField label="Joined on (optional)" value={form.joinedOn} onChange={(k) => set('joinedOn', k)} past={3650} future={30} optional />
        <BizField label="Monthly salary (optional)" value={form.salary} onChangeText={(t) => set('salary', t.replace(/[^\d,]/g, ''))} placeholder="0" keyboardType="number-pad" prefix="₹" maxLength={10} />
        <BizField label="Address (optional)" value={form.address} onChangeText={(t) => set('address', t)} placeholder="Home address" multiline maxLength={300} />
        <BizField label="Note (optional)" value={form.note} onChangeText={(t) => set('note', t)} placeholder="e.g. Handles Gujarati calls" multiline maxLength={500} />
        {editing ? (
          <BizChoice label="Working here" options={[{ key: 'yes', label: 'Working' }, { key: 'no', label: 'Left' }]} value={form.active ? 'yes' : 'no'} onChange={(k) => set('active', k === 'yes')} />
        ) : null}
      </BizSheet>

      <StaffAttendanceSheet employee={attFor} onClose={() => setAttFor(null)} onChanged={() => void load()} />
      <TrackingSheet employee={trackFor} onClose={() => setTrackFor(null)} />
    </AdminListShell>
  );
}

/* ------------------------------------------------------------------ */
/* Office staff attendance: mark a day + the month                     */
/* ------------------------------------------------------------------ */

function StaffAttendanceSheet({ employee, onClose, onChanged }: { employee: Employee | null; onClose: () => void; onChanged: () => void }) {
  const today = istTodayKey();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState<StaffMonth | null>(null);
  const [day, setDay] = useState(today);
  const [status, setStatus] = useState<Exclude<AttendanceStatus, 'not_marked'>>('present');
  const [inTime, setInTime] = useState('');
  const [outTime, setOutTime] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!employee) return;
    try {
      const { data: res } = await api.get<StaffMonth>(`/admin/office/staff/${employee.id}/attendance`, { params: { month }, skipCache: true });
      setData(res);
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not load attendance') });
    }
  }, [employee, month]);

  useEffect(() => {
    if (employee) {
      setDay(today);
      setStatus('present');
      setInTime('');
      setOutTime('');
      setMonth(today.slice(0, 7));
    } else setData(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee]);

  useEffect(() => {
    void load();
  }, [load]);

  const timeOk = (t: string) => !t || /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

  async function save() {
    if (!employee || busy || !timeOk(inTime) || !timeOk(outTime)) return;
    setBusy(true);
    try {
      await api.put(`/admin/office/staff/${employee.id}/attendance`, { date: day, status, inTime, outTime }, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: `${employee.name}: ${ATT[status].label}`, text2: formatDayKey(day, true) });
      if (day.slice(0, 7) !== month) setMonth(day.slice(0, 7));
      else await load();
      onChanged();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not mark attendance') });
    } finally {
      setBusy(false);
    }
  }

  const shiftMonth = (by: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (next <= today.slice(0, 7)) setMonth(next);
  };
  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <BizSheet
      visible={employee !== null}
      title={employee ? `${employee.name} · attendance` : 'Attendance'}
      subtitle={employee ? `${employee.designation} · ID ${employee.code}` : undefined}
      onClose={onClose}
      busy={busy}
      canSave={timeOk(inTime) && timeOk(outTime)}
      saveLabel={`Mark ${ATT[status].label}`}
      onSave={() => void save()}
    >
      <BizDateField label="Day" value={day} onChange={(k) => setDay(k || today)} past={365} future={0} />
      <BizChoice label="Status" options={MARKS.map((k) => ({ key: k, label: ATT[k].label }))} value={status} onChange={(k) => setStatus(k as typeof status)} />
      <View style={styles.twoCol}>
        <View style={styles.flex}>
          <BizField label="In time (optional)" value={inTime} onChangeText={setInTime} placeholder="09:30" maxLength={5} hint={timeOk(inTime) ? undefined : 'Like 09:30'} />
        </View>
        <View style={styles.flex}>
          <BizField label="Out time (optional)" value={outTime} onChangeText={setOutTime} placeholder="18:30" maxLength={5} hint={timeOk(outTime) ? undefined : 'Like 18:30'} />
        </View>
      </View>
      <View style={styles.monthHead}>
        <BizPill label="‹ Prev" onPress={() => shiftMonth(-1)} />
        <Text style={styles.monthTitle}>{monthLabel}</Text>
        <BizPill label="Next ›" onPress={() => shiftMonth(1)} />
      </View>
      {data ? (
        <>
          <Text style={styles.small}>
            Present {data.counts.present} · Half day {data.counts.half_day} · Absent {data.counts.absent} · Leave {data.counts.leave}
          </Text>
          {data.days.length === 0 ? <Text style={styles.small}>Nothing marked this month.</Text> : null}
          {[...data.days].reverse().map((d) => (
            <View key={d.date} style={styles.dayRow}>
              <Text style={styles.dayDate}>{formatDayKey(d.date, true)}</Text>
              <StatusBadge label={ATT[d.status].label} tone={ATT[d.status].tone} />
              <Text style={[styles.small, styles.flex]} numberOfLines={1}>
                {[d.inTime && `In ${d.inTime}`, d.outTime && `Out ${d.outTime}`, d.note].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ))}
        </>
      ) : (
        <Spinner />
      )}
    </BizSheet>
  );
}

/* ------------------------------------------------------------------ */
/* Technician tracking                                                 */
/* ------------------------------------------------------------------ */

const JOB_STATUS: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  in_progress: 'Working now',
  awaiting_verification: 'Awaiting code',
  completed: 'Completed',
};

function TrackingSheet({ employee, onClose }: { employee: Employee | null; onClose: () => void }) {
  const [data, setData] = useState<TechnicianTracking | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!employee) {
      setData(null);
      setError(null);
      return;
    }
    api
      .get<TechnicianTracking>(`/admin/office/technicians/${employee.id}/tracking`, { skipCache: true })
      .then(({ data: res }) => setData(res))
      .catch((err) => setError(getApiErrorMessage(err, 'Could not load tracking')));
  }, [employee]);

  const last = data?.points[0];
  return (
    <SheetModal
      visible={employee !== null}
      onClose={onClose}
      dialogWidth={560}
      header={
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>{employee ? `${employee.name} · tracking` : 'Tracking'}</Text>
          <Text style={styles.small}>Location comes from the geotagged photos the technician takes at each job step.</Text>
        </View>
      }
    >
      <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetBody}>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!data && !error ? <Spinner /> : null}
        {data ? (
          <>
            <View style={styles.trackBox}>
              <MapPin size={18} color={colors.forest} />
              <View style={styles.flex}>
                <Text style={styles.trackTitle}>{last ? 'Last known location' : 'No location yet'}</Text>
                <Text style={styles.small}>
                  {last ? `${last.address} · ${last.at ? new Date(last.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : ''} · ${last.bookingRef}` : 'It shows once they upload a step photo on a job.'}
                </Text>
              </View>
              {last ? <BizPill label="Open map" tone="strong" onPress={() => openExternalUrl(mapsUrl(last.lat, last.lng))} /> : null}
            </View>
            <Text style={styles.section}>
              Today · {data.attendance.status === 'present' ? `checked in ${time(data.attendance.inAt)}` : ATT[(data.attendance.status as AttendanceStatus) in ATT ? (data.attendance.status as AttendanceStatus) : 'not_marked'].label}
              {data.technician.onDuty ? ' · on duty' : ' · off duty'}
            </Text>
            {data.jobs.length === 0 ? <Text style={styles.small}>No visits today.</Text> : null}
            {data.jobs.map((j) => (
              <Pressable key={j.id} onPress={() => { onClose(); appPush(adminRoutes.booking(j.id)); }} style={({ pressed }) => [styles.jobRow, pressed && styles.pressed]}>
                <View style={styles.flex}>
                  <Text style={styles.trackTitle} numberOfLines={1}>
                    {j.ref} · {j.serviceName}
                  </Text>
                  <Text style={styles.small} numberOfLines={2}>
                    {[j.customerName, j.time || j.slot, j.address].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <StatusBadge label={JOB_STATUS[j.status] ?? j.status} tone={j.status === 'in_progress' ? 'warning' : j.status === 'completed' ? 'success' : 'neutral'} />
              </Pressable>
            ))}
            {data.points.length > 1 ? <Text style={styles.section}>Earlier locations</Text> : null}
            {data.points.slice(1).map((p, i) => (
              <View key={`${p.bookingId}-${i}`} style={styles.jobRow}>
                <View style={styles.flex}>
                  <Text style={styles.small} numberOfLines={2}>
                    {p.address}
                  </Text>
                  <Text style={styles.tiny}>
                    {p.at ? new Date(p.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : ''} · {p.bookingRef} · {p.step}
                  </Text>
                </View>
                <BizPill label="Map" onPress={() => openExternalUrl(mapsUrl(p.lat, p.lng))} />
              </View>
            ))}
            {employee?.phone ? (
              <View style={styles.rowActions}>
                <BizPill label="Call technician" onPress={() => callPhone(employee.phone!)} />
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl * 2, paddingTop: spacing.xs },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  empty: { alignItems: 'center', paddingVertical: spacing.xl, gap: 6 },
  emptyTitle: { fontFamily: fonts.bodySemi, fontSize: 15, color: ui.text },
  emptySub: { fontFamily: fonts.body, fontSize: 13, color: ui.textSecondary, textAlign: 'center', maxWidth: 360 },
  statusCell: { gap: 3, alignItems: 'flex-start' },
  small: { fontFamily: fonts.body, fontSize: 12, color: ui.textSecondary },
  tiny: { fontFamily: fonts.body, fontSize: 11, color: ui.textTertiary, marginTop: 2 },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  card: { backgroundColor: colors.white, borderRadius: 20, borderWidth: 1, borderColor: ui.hairline, borderTopWidth: 3, padding: 14, marginBottom: 12 },
  cardYes: { borderTopColor: '#7BC48F' },
  cardNo: { borderTopColor: '#F09A9A' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#FFF7E0', borderWidth: 1, borderColor: '#F3DFA6', alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: fonts.bodyBold, fontSize: 17, color: ui.text },
  idPill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: ui.textSecondary,
    backgroundColor: '#F1F2F0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  yesNo: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  yes: { backgroundColor: '#EEF8F1', borderColor: '#BFE3C9' },
  no: { backgroundColor: '#FFF0F0', borderColor: '#F3C2C2' },
  open: { backgroundColor: '#F6F6F4', borderColor: '#E4E4E0' },
  yesNoText: { fontFamily: fonts.bodyBold, fontSize: 12.5 },
  section: { fontFamily: fonts.bodySemi, fontSize: 14, color: ui.text, marginTop: 12, marginBottom: 6 },
  detail: { flexDirection: 'row', gap: 6, borderRadius: 12, borderWidth: 1, borderColor: '#F3E3B5', backgroundColor: '#FFFBEE', paddingHorizontal: 12, paddingVertical: 9 },
  detailPlain: { flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 9 },
  detailLabel: { fontFamily: fonts.body, fontSize: 13.5, color: ui.textSecondary },
  detailValue: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 13.5, color: colors.amberInk },
  detailStrong: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 13.5, color: ui.text },
  twoCol: { flexDirection: 'row', gap: 10 },
  monthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm, marginBottom: 6 },
  monthTitle: { fontFamily: fonts.bodySemi, fontSize: 14, color: ui.text },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.border },
  dayDate: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: ui.text, width: 96 },
  sheetHead: { gap: 4, paddingHorizontal: spacing.md + 4 },
  sheetTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: ui.text },
  sheetScroll: { maxHeight: 560 },
  sheetBody: { paddingHorizontal: spacing.md + 4, paddingBottom: spacing.lg, gap: 4 },
  error: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.error },
  trackBox: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, borderWidth: 1, borderColor: '#CFE7D6', backgroundColor: '#EEF8F1', padding: 12 },
  trackTitle: { fontFamily: fonts.bodySemi, fontSize: 13.5, color: ui.text },
  jobRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.border },
});
