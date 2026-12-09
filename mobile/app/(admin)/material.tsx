import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import {
  BizCard,
  BizChoice,
  BizDateField,
  BizField,
  BizSheet,
  MATERIAL_UNITS,
  MATERIAL_UNIT_LABELS,
  SuggestionChips,
  TechnicianField,
  qtyLabel,
} from '@/components/admin/business/BizKit';
import {
  DateRangePicker,
  FILTER_RANGE_PRESETS,
  formatDayKey,
  istTodayKey,
  resolveDateRange,
  type DateRangeValue,
} from '@/components/admin/DateRangePicker';
import { initials } from '@/components/kit/format';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminSearchField } from '@/components/kit/AdminPageKit';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { haptic } from '@/lib/motion';
import { adminRoutes } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { MaterialIssue, MaterialPage, MaterialUnit } from '@/types/business';

type Extra = Pick<MaterialPage, 'summary' | 'itemSuggestions'>;
type TechPick = { id: string; name: string };

type Form = {
  date: string;
  technician: TechPick | null;
  item: string;
  quantity: string;
  unit: MaterialUnit;
  note: string;
};

function emptyForm(technician: TechPick | null): Form {
  return { date: istTodayKey(), technician, item: '', quantity: '', unit: 'pcs', note: '' };
}

function formOf(m: MaterialIssue): Form {
  return {
    date: m.date,
    technician: { id: m.technicianId, name: m.technicianName },
    item: m.item,
    quantity: String(m.quantity),
    unit: m.unit,
    note: m.note ?? '',
  };
}

export default function AdminMaterialScreen() {
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: 'thisMonth' });
  const range = resolveDateRange(rangeValue);
  const [tech, setTech] = useState<TechPick | null>(null);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [editing, setEditing] = useState<MaterialIssue | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<Form>(() => emptyForm(null));
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const query = useMemo(
    () => ({
      ...(range ? { from: range.from, to: range.to } : {}),
      technicianId: tech?.id,
      q: debouncedSearch.trim() || undefined,
    }),
    [range?.from, range?.to, tech?.id, debouncedSearch],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<MaterialPage>('/admin/business/material', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      setSuggestions(data.itemSuggestions);
      return { items: data.issues, meta: data, extra: { summary: data.summary, itemSuggestions: data.itemSuggestions } };
    },
    [query],
  );

  const list = useAdminPagedList<MaterialIssue, Extra>({
    fetchPage,
    deps: [query],
    keyOf: (m) => m.id,
    errorMessage: 'Could not load material',
  });
  useStaleFocusRefresh(() => list.refresh(), 30_000);
  const summary = list.extra?.summary;

  const openNew = useCallback(() => {
    setEditing(null);
    setForm(emptyForm(tech));
    setSheetOpen(true);
  }, [tech]);

  const openEdit = useCallback((m: MaterialIssue) => {
    setEditing(m);
    setForm(formOf(m));
    setSheetOpen(true);
  }, []);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const quantity = Math.round(Number(form.quantity.replace(',', '.')) * 100) / 100;
  const qtyOk = Number.isFinite(quantity) && quantity > 0 && quantity <= 100_000;
  const canSave = Boolean(form.technician) && form.item.trim().length >= 2 && qtyOk && Boolean(form.date);

  async function save() {
    if (!canSave || busy || !form.technician) return;
    setBusy(true);
    const payload = {
      date: form.date,
      technicianId: form.technician.id,
      item: form.item.trim(),
      quantity,
      unit: form.unit,
      note: form.note.trim(),
    };
    try {
      if (editing) await api.patch(`/admin/business/material/${editing.id}`, payload, { skipErrorToast: true });
      else await api.post('/admin/business/material', payload, { skipErrorToast: true });
      haptic('success');
      Toast.show({
        type: 'success',
        text1: editing ? 'Entry saved' : 'Material added',
        text2: `${qtyLabel(quantity, form.unit)} ${payload.item} → ${form.technician.name}`,
      });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the entry') });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    const ok = await confirmAsync({
      title: 'Delete this entry?',
      message: `${qtyLabel(editing.quantity, editing.unit)} ${editing.item} for ${editing.technicianName} is removed for good.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(`/admin/business/material/${editing.id}`, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: 'Entry deleted' });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not delete the entry') });
    } finally {
      setBusy(false);
    }
  }

  const columns = useMemo<AdminTableColumn<MaterialIssue>[]>(
    () => [
      { key: 'date', title: 'Date', width: 110, render: (m) => <TableText>{formatDayKey(m.date)}</TableText> },
      { key: 'tech', title: 'Technician', flex: 1, minWidth: 160, render: (m) => <TableText strong>{m.technicianName}</TableText> },
      { key: 'item', title: 'Material', flex: 1.3, minWidth: 180, render: (m) => <TableTwoLine title={m.item} sub={m.note} /> },
      { key: 'qty', title: 'Quantity', width: 130, align: 'right', render: (m) => <TableText strong>{qtyLabel(m.quantity, m.unit)}</TableText> },
      { key: 'by', title: 'Given by', width: 120, render: (m) => <TableText muted>{m.createdBy.name}</TableText> },
    ],
    [],
  );

  const itemSuggestions = suggestions
    .filter((s) => !form.item || s.toLowerCase().includes(form.item.trim().toLowerCase()))
    .filter((s) => s !== form.item)
    .slice(0, 10);

  const header = (
    <View style={styles.header}>
      <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} presets={FILTER_RANGE_PRESETS} />
      {summary && summary.technicians.length ? (
        <View style={styles.summary}>
          <Text style={styles.summaryTitle}>
            {tech ? `Given to ${tech.name}` : 'Given to each technician'} · tap a name to see only theirs
          </Text>
          {summary.technicians.map((t) => {
            const active = tech?.id === t.technicianId;
            return (
              <Pressable
                key={t.technicianId}
                onPress={() => setTech(active ? null : { id: t.technicianId, name: t.name })}
                style={({ pressed }) => [styles.techRow, active && styles.techRowActive, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${t.name}, ${t.entries} entries`}
              >
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials(t.name)}</Text>
                </View>
                <View style={styles.flex}>
                  <Text style={styles.techName}>
                    {t.name} <Text style={styles.techCount}>· {t.entries} {t.entries === 1 ? 'entry' : 'entries'}</Text>
                  </Text>
                  <Text style={styles.techItems}>{t.items.map((i) => `${i.item} ${qtyLabel(i.quantity, i.unit)}`).join(' · ')}</Text>
                </View>
                {active ? <Text style={styles.clear}>Show all</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search material or note" />
    </View>
  );

  const filtered = Boolean(tech) || Boolean(debouncedSearch);

  return (
    <AdminListShell
      title="Material"
      subtitle={summary ? `${summary.entries} ${summary.entries === 1 ? 'entry' : 'entries'} · what each technician was given` : 'What each technician was given'}
      rightAction={<AdminAddButton label="Give material" onPress={openNew} />}
      backFallback={adminRoutes.business}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(m) => m.id}
        header={header}
        onRowPress={openEdit}
        rowLabel={(m) => `${qtyLabel(m.quantity, m.unit)} ${m.item} to ${m.technicianName}, ${formatDayKey(m.date)}. Edit entry`}
        noun="entries"
        emptyTitle={filtered ? 'No entries match' : 'No material given in this period'}
        emptyMessage={filtered ? 'Try another technician or search' : 'Write down the chemical and items you hand to technicians'}
        emptyActionLabel={filtered ? undefined : 'Give material'}
        onEmptyAction={filtered ? undefined : openNew}
        skeletonVariant="leave"
        renderCard={(m) => (
          <BizCard
            title={`${m.item}`}
            sub={m.technicianName}
            meta={[formatDayKey(m.date), m.note].filter(Boolean).join(' · ')}
            amount={qtyLabel(m.quantity, m.unit)}
            onPress={() => openEdit(m)}
            accessibilityLabel={`${qtyLabel(m.quantity, m.unit)} ${m.item} to ${m.technicianName}. Edit entry`}
          />
        )}
      />

      <BizSheet
        visible={sheetOpen}
        title={editing ? 'Edit entry' : 'Give material'}
        subtitle={editing ? `Added by ${editing.createdBy.name}` : 'Which technician, what and how much'}
        onClose={() => setSheetOpen(false)}
        busy={busy}
        canSave={canSave}
        saveLabel={editing ? 'Save' : 'Add entry'}
        onSave={() => void save()}
        onDelete={editing ? () => void remove() : undefined}
      >
        <TechnicianField value={form.technician} onChange={(t) => set('technician', t)} />
        <BizField label="Material" value={form.item} onChangeText={(t) => set('item', t)} placeholder="e.g. Gel bait, Imidacloprid 30%" maxLength={80} />
        <SuggestionChips items={itemSuggestions} onPick={(v) => set('item', v)} />
        <BizField
          label="Quantity"
          value={form.quantity}
          onChangeText={(t) => set('quantity', t.replace(/[^\d.,]/g, ''))}
          placeholder="e.g. 2 or 1.5"
          keyboardType="decimal-pad"
          maxLength={8}
        />
        <BizChoice
          label="Unit"
          options={MATERIAL_UNITS.map((u) => ({ key: u, label: MATERIAL_UNIT_LABELS[u] }))}
          value={form.unit}
          onChange={(k) => set('unit', k as MaterialUnit)}
        />
        <BizDateField label="Date given" value={form.date} onChange={(k) => set('date', k || istTodayKey())} past={365} future={0} />
        <BizField label="Note (optional)" value={form.note} onChangeText={(t) => set('note', t)} placeholder="e.g. For Navrangpura jobs this week" multiline maxLength={300} />
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  summary: {
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
    padding: 12,
    borderRadius: 18,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: ui.hairline,
    gap: 4,
  },
  summaryTitle: { fontFamily: fonts.bodySemi, fontSize: 12.5, color: ui.textSecondary, marginBottom: 4 },
  techRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
  techRowActive: { backgroundColor: ui.brandSoft },
  avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: fonts.displayExtra, fontSize: 11, color: colors.white },
  techName: { fontFamily: fonts.bodySemi, fontSize: 14, color: ui.text },
  techCount: { fontFamily: fonts.body, fontSize: 12.5, color: ui.textTertiary },
  techItems: { fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17, color: ui.textSecondary, marginTop: 1 },
  clear: { fontFamily: fonts.bodySemi, fontSize: 12.5, color: colors.forest },
});
