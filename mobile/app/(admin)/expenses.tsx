import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { TableText, TableTwoLine, type AdminTableColumn } from '@/components/admin/AdminDataTable';
import { AdminPagedList, useAdminPagedList } from '@/components/admin/AdminPagedList';
import {
  BizCard,
  BizChoice,
  BizDateField,
  BizField,
  BizSheet,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_MODE_LABELS,
} from '@/components/admin/business/BizKit';
import {
  DateRangePicker,
  FILTER_RANGE_PRESETS,
  formatDayKey,
  istTodayKey,
  resolveDateRange,
  type DateRangeValue,
} from '@/components/admin/DateRangePicker';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminAddButton } from '@/components/kit/AdminAddButton';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { AdminFilterChips, AdminSearchField, AdminStatStrip } from '@/components/kit/AdminPageKit';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { haptic } from '@/lib/motion';
import { adminRoutes } from '@/lib/routes';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { Expense, ExpenseCategory, ExpenseMode, ExpenseTotals, ExpensesPage } from '@/types/business';

const CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[];
const MODES = Object.keys(EXPENSE_MODE_LABELS) as ExpenseMode[];
const MODE_TONES: Record<ExpenseMode, BadgeTone> = { cash: 'gold', upi: 'sky', bank: 'info' };

type Form = {
  date: string;
  paidTo: string;
  amount: string;
  category: ExpenseCategory;
  mode: ExpenseMode;
  reference: string;
  note: string;
};

function emptyForm(): Form {
  return { date: istTodayKey(), paidTo: '', amount: '', category: 'material', mode: 'cash', reference: '', note: '' };
}

function formOf(e: Expense): Form {
  return {
    date: e.date,
    paidTo: e.paidTo,
    amount: String(e.amount),
    category: e.category,
    mode: e.mode,
    reference: e.reference ?? '',
    note: e.note ?? '',
  };
}

export default function AdminExpensesScreen() {
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: 'thisMonth' });
  const range = resolveDateRange(rangeValue);
  const [mode, setMode] = useState<'all' | ExpenseMode>('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<Form>(emptyForm);
  const [busy, setBusy] = useState(false);

  const query = useMemo(
    () => ({
      ...(range ? { from: range.from, to: range.to } : {}),
      mode,
      q: debouncedSearch.trim() || undefined,
    }),
    [range?.from, range?.to, mode, debouncedSearch],
  );

  const fetchPage = useCallback(
    async (page: number, limit: number) => {
      const { data } = await api.get<ExpensesPage>('/admin/business/expenses', {
        ...screenLoadConfig,
        params: { ...query, page, limit },
        skipCache: true,
      });
      return { items: data.expenses, meta: data, extra: data.totals };
    },
    [query],
  );

  const list = useAdminPagedList<Expense, ExpenseTotals>({
    fetchPage,
    deps: [query],
    keyOf: (e) => e.id,
    errorMessage: 'Could not load expenses',
  });
  useStaleFocusRefresh(() => list.refresh(), 30_000);
  const totals = list.extra;

  const openNew = useCallback(() => {
    setEditing(null);
    setForm(emptyForm());
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((e: Expense) => {
    setEditing(e);
    setForm(formOf(e));
    setSheetOpen(true);
  }, []);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const amount = Math.round(Number(form.amount.replace(/[,\s₹]/g, '')));
  const amountOk = Number.isFinite(amount) && amount >= 1 && amount <= 10_000_000;
  const canSave = form.paidTo.trim().length >= 2 && amountOk && Boolean(form.date);

  async function save() {
    if (!canSave || busy) return;
    setBusy(true);
    const payload = {
      date: form.date,
      paidTo: form.paidTo.trim(),
      amount,
      category: form.category,
      mode: form.mode,
      reference: form.reference.trim(),
      note: form.note.trim(),
    };
    try {
      if (editing) await api.patch(`/admin/business/expenses/${editing.id}`, payload, { skipErrorToast: true });
      else await api.post('/admin/business/expenses', payload, { skipErrorToast: true });
      haptic('success');
      Toast.show({
        type: 'success',
        text1: editing ? 'Expense saved' : 'Expense added',
        text2: `${formatINR(amount)} to ${payload.paidTo} · ${EXPENSE_MODE_LABELS[payload.mode]}`,
      });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the expense') });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    const ok = await confirmAsync({
      title: 'Delete this expense?',
      message: `${formatINR(editing.amount)} to ${editing.paidTo} on ${formatDayKey(editing.date, true)} is removed for good.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(`/admin/business/expenses/${editing.id}`, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: 'Expense deleted' });
      setSheetOpen(false);
      await list.refresh();
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not delete the expense') });
    } finally {
      setBusy(false);
    }
  }

  const columns = useMemo<AdminTableColumn<Expense>[]>(
    () => [
      { key: 'date', title: 'Date', width: 110, render: (e) => <TableText>{formatDayKey(e.date)}</TableText> },
      {
        key: 'paidTo',
        title: 'Paid to',
        flex: 1.4,
        minWidth: 200,
        render: (e) => <TableTwoLine title={e.paidTo} sub={EXPENSE_CATEGORY_LABELS[e.category]} />,
      },
      { key: 'mode', title: 'How', width: 100, render: (e) => <StatusBadge label={e.modeLabel} tone={MODE_TONES[e.mode]} /> },
      {
        key: 'note',
        title: 'Note / ref',
        flex: 1.2,
        minWidth: 160,
        render: (e) => <TableTwoLine strong={false} title={e.note || '—'} sub={e.reference} />,
      },
      { key: 'by', title: 'Added by', width: 120, render: (e) => <TableText muted>{e.createdBy.name}</TableText> },
      { key: 'amount', title: 'Amount', width: 120, align: 'right', render: (e) => <TableText strong>{formatINR(e.amount)}</TableText> },
    ],
    [],
  );

  const topCategories = (totals?.byCategory ?? []).slice(0, 4);

  const header = (
    <View style={styles.header}>
      <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} presets={FILTER_RANGE_PRESETS} />
      {totals ? (
        <AdminStatStrip
          flush
          items={[
            { label: 'Total paid', value: formatINR(totals.total), color: colors.error },
            { label: 'Cash', value: formatINR(totals.cash) },
            { label: 'UPI', value: formatINR(totals.upi) },
            { label: 'Bank', value: formatINR(totals.bank) },
          ]}
        />
      ) : null}
      <AdminSearchField value={search} onChangeText={setSearch} placeholder="Search who was paid, note or reference" />
      <AdminFilterChips
        chips={[
          { key: 'all', label: totals ? `All ${totals.counts.all}` : 'All' },
          { key: 'cash', label: totals ? `Cash ${totals.counts.cash}` : 'Cash' },
          { key: 'upi', label: totals ? `UPI ${totals.counts.upi}` : 'UPI' },
          { key: 'bank', label: totals ? `Bank ${totals.counts.bank}` : 'Bank' },
        ]}
        selected={mode}
        onSelect={(k) => setMode(k as 'all' | ExpenseMode)}
      />
      {topCategories.length ? (
        <Text style={styles.hint}>
          {topCategories.map((c) => `${EXPENSE_CATEGORY_LABELS[c.category]} ${formatINR(c.amount)}`).join(' · ')}
        </Text>
      ) : null}
    </View>
  );

  const filtered = mode !== 'all' || Boolean(debouncedSearch);

  return (
    <AdminListShell
      title="Expenses"
      subtitle={totals ? `${formatINR(totals.total)} paid in this period` : 'Who was paid, how much, cash or bank'}
      rightAction={<AdminAddButton label="Add expense" onPress={openNew} />}
      backFallback={adminRoutes.business}
    >
      <AdminPagedList
        list={list}
        columns={columns}
        keyExtractor={(e) => e.id}
        header={header}
        onRowPress={openEdit}
        rowLabel={(e) => `${formatINR(e.amount)} to ${e.paidTo}, ${e.modeLabel}, ${formatDayKey(e.date)}. Edit expense`}
        noun="expenses"
        emptyTitle={filtered ? 'No expenses match' : 'No expenses in this period'}
        emptyMessage={filtered ? 'Try another filter or search' : 'Write down money paid for chemical, fuel, rent, salary advance…'}
        emptyActionLabel={filtered ? undefined : 'Add expense'}
        onEmptyAction={filtered ? undefined : openNew}
        skeletonVariant="payroll"
        renderCard={(e) => (
          <BizCard
            title={e.paidTo}
            sub={EXPENSE_CATEGORY_LABELS[e.category]}
            meta={[formatDayKey(e.date), e.note, e.reference].filter(Boolean).join(' · ')}
            amount={formatINR(e.amount)}
            badge={{ label: e.modeLabel, tone: MODE_TONES[e.mode] }}
            onPress={() => openEdit(e)}
            accessibilityLabel={`${formatINR(e.amount)} to ${e.paidTo}. Edit expense`}
          />
        )}
      />

      <BizSheet
        visible={sheetOpen}
        title={editing ? 'Edit expense' : 'Add expense'}
        subtitle={editing ? `Added by ${editing.createdBy.name}` : 'Money paid out: to whom, how much and how'}
        onClose={() => setSheetOpen(false)}
        busy={busy}
        canSave={canSave}
        saveLabel={editing ? 'Save' : amountOk ? `Add ${formatINR(amount)}` : 'Add expense'}
        onSave={() => void save()}
        onDelete={editing ? () => void remove() : undefined}
      >
        <BizField label="Paid to" value={form.paidTo} onChangeText={(t) => set('paidTo', t)} placeholder="Person or shop, e.g. Shree Agro Chemicals" maxLength={80} autoCapitalize="words" />
        <BizField
          label="Amount"
          value={form.amount}
          onChangeText={(t) => set('amount', t.replace(/[^\d,]/g, ''))}
          placeholder="0"
          keyboardType="number-pad"
          prefix="₹"
          maxLength={10}
        />
        <BizChoice
          label="How was it paid"
          options={MODES.map((m) => ({ key: m, label: EXPENSE_MODE_LABELS[m] }))}
          value={form.mode}
          onChange={(k) => set('mode', k as ExpenseMode)}
        />
        <BizChoice
          label="For what"
          options={CATEGORIES.map((c) => ({ key: c, label: EXPENSE_CATEGORY_LABELS[c] }))}
          value={form.category}
          onChange={(k) => set('category', k as ExpenseCategory)}
        />
        <BizDateField label="Date" value={form.date} onChange={(k) => set('date', k || istTodayKey())} past={365} future={0} />
        <BizField label="Bill / UPI reference (optional)" value={form.reference} onChangeText={(t) => set('reference', t)} placeholder="e.g. Bill 1245 or UPI ref" maxLength={80} />
        <BizField label="Note (optional)" value={form.note} onChangeText={(t) => set('note', t)} placeholder="e.g. 5 L Imidacloprid" multiline maxLength={300} />
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.xs },
  hint: { fontFamily: fonts.body, fontSize: 12, color: ui.textTertiary, marginBottom: spacing.sm },
});
