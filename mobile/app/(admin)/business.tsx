import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BellRing, ChevronRight, ClipboardList, Package, Receipt, type LucideIcon } from 'lucide-react-native';
import { BizStat, dueLabel } from '@/components/admin/business/BizKit';
import { DateRangePicker, addDaysKey, resolveDateRange, type DateRangeValue } from '@/components/admin/DateRangePicker';
import { formatINR, formatIndianNumber } from '@/components/charts/chartFormat';
import { AdminListShell, AdminSectionTitle } from '@/components/kit/AdminListShell';
import { ListEmptyRetry } from '@/components/ui/ListEmptyRetry';
import { Spinner } from '@/components/ui/Spinner';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { formatSlotLabel } from '@/lib/dates';
import { adminRoutes, appPush } from '@/lib/routes';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import { useWideWebLayout } from '@/lib/webAdmin';
import type { BusinessOverview } from '@/types/business';

function Section({ title, hint, actionLabel, onAction, children }: { title: string; hint?: string; actionLabel?: string; onAction?: () => void; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AdminSectionTitle title={title} hint={hint} actionLabel={actionLabel} onAction={onAction} flush />
      <View style={styles.panel}>{children}</View>
    </View>
  );
}

function Row({ title, sub, value, valueTone, onPress }: { title: string; sub?: string; value?: string; valueTone?: 'green' | 'red' | 'amber'; onPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={[title, sub, value].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.flex}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text style={styles.rowSub} numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text
          style={[
            styles.rowValue,
            valueTone === 'green' && { color: colors.forest },
            valueTone === 'red' && { color: colors.error },
            valueTone === 'amber' && { color: colors.amberInk },
          ]}
        >
          {value}
        </Text>
      ) : null}
      {onPress ? <ChevronRight size={16} color={ui.textTertiary} strokeWidth={2.2} /> : null}
    </Pressable>
  );
}

function Tool({ icon: Icon, label, sub, onPress }: { icon: LucideIcon; label: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}, ${sub}`} style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
      <View style={styles.toolIcon}>
        <Icon size={18} color={colors.forest} strokeWidth={2.2} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.toolLabel}>{label}</Text>
        <Text style={styles.toolSub} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      <ChevronRight size={16} color={ui.textTertiary} strokeWidth={2.2} />
    </Pressable>
  );
}

function plural(n: number, one: string, many: string): string {
  return `${formatIndianNumber(n)} ${n === 1 ? one : many}`;
}

export default function AdminBusinessScreen() {
  const wide = useWideWebLayout();
  const [rangeValue, setRangeValue] = useState<DateRangeValue>({ preset: '30d' });
  const range = resolveDateRange(rangeValue);
  const [data, setData] = useState<BusinessOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const { data: res } = await api.get<BusinessOverview>('/admin/business/overview', {
        ...screenLoadConfig,
        params: range ? { from: range.from, to: range.to } : undefined,
        skipCache: true,
      });
      if (id !== requestId.current) return;
      setData(res);
      setError(null);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(getApiErrorMessage(err, 'Could not load the business overview'));
    }
  }, [range?.from, range?.to]);

  useEffect(() => {
    void load();
  }, [load]);
  useStaleFocusRefresh(() => load(), 15_000);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const shell = (children: ReactNode) => (
    <AdminListShell title="Business" subtitle="Customers, visits, money, team & stock at a glance" backFallback={adminRoutes.team}>
      {children}
    </AdminListShell>
  );

  if (!data) {
    return shell(
      error ? (
        <ListEmptyRetry message={error} onRetry={() => void load()} />
      ) : (
        <View style={styles.loading}>
          <Spinner />
        </View>
      ),
    );
  }

  const { from, to } = data.range;
  const m = data.money;
  const upcomingTo = addDaysKey(data.today, data.upcoming.days - 1);

  // Eight tiles: four per row on a desktop browser, two per row on a phone.
  const tileStyle = [styles.tileWrap, { flexBasis: wide ? '23%' : '46%' } as const];

  const tiles = (
    <View style={styles.tiles}>
      <Pressable style={tileStyle} onPress={() => appPush(adminRoutes.customers)} accessibilityRole="button" accessibilityLabel="Customers">
        <BizStat label="Customers" value={formatIndianNumber(data.customers.total)} sub={`+${data.customers.newInRange} new in this period`} tone="green" />
      </Pressable>
      <Pressable
        style={tileStyle}
        onPress={() => appPush(adminRoutes.bookingsFiltered({ status: 'pending,confirmed', from: data.today, to: upcomingTo }))}
        accessibilityRole="button"
        accessibilityLabel="Upcoming visits"
      >
        <BizStat label={`Visits next ${data.upcoming.days} days`} value={formatIndianNumber(data.upcoming.count)} sub="Pending + confirmed" tone="sky" />
      </Pressable>
      <Pressable
        style={tileStyle}
        onPress={() => appPush({ pathname: adminRoutes.bookings, params: { status: 'completed', from, to, dateField: 'completed' } })}
        accessibilityRole="button"
        accessibilityLabel="Bills made"
      >
        <BizStat label="Bills made" value={formatIndianNumber(data.bills.count)} sub={`${formatINR(data.bills.total)} billed (completed jobs)`} />
      </Pressable>
      <View style={tileStyle}>
        <BizStat label="Money received" value={formatINR(m.received)} sub={`Cash ${formatINR(m.cash.amount)} · Bank/UPI ${formatINR(m.bank.amount)}`} tone="green" />
      </View>
      <Pressable style={tileStyle} onPress={() => appPush(adminRoutes.expenses)} accessibilityRole="button" accessibilityLabel="Expenses">
        <BizStat label="Expenses" value={formatINR(data.expenses.total)} sub={plural(data.expenses.count, 'entry', 'entries')} tone="red" />
      </Pressable>
      <Pressable style={tileStyle} onPress={() => appPush(adminRoutes.inquiries)} accessibilityRole="button" accessibilityLabel="Inquiries">
        <BizStat
          label="Open inquiries"
          value={formatIndianNumber(data.inquiries.open)}
          sub={data.inquiries.followUpsDue ? `${data.inquiries.followUpsDue} to call back now` : `${data.inquiries.inRange} new in this period`}
          tone={data.inquiries.followUpsDue ? 'amber' : undefined}
        />
      </Pressable>
      <Pressable style={tileStyle} onPress={() => appPush(adminRoutes.reminders)} accessibilityRole="button" accessibilityLabel="Reminders">
        <BizStat
          label="Reminders"
          value={formatIndianNumber(data.reminders.today + data.reminders.overdue)}
          sub={`${data.reminders.today} today · ${data.reminders.overdue} overdue`}
          tone={data.reminders.overdue ? 'red' : data.reminders.today ? 'amber' : undefined}
        />
      </Pressable>
      <Pressable style={tileStyle} onPress={() => appPush(adminRoutes.leave)} accessibilityRole="button" accessibilityLabel="Technician leave">
        <BizStat label="Leave days" value={formatIndianNumber(data.leave.totalDays)} sub={plural(data.leave.technicians.length, 'technician', 'technicians')} />
      </Pressable>
    </View>
  );

  const money = (
    <Section title="Money received" hint="From customers, by how each booking was marked paid">
      <Row title="Cash" sub={plural(m.cash.count, 'booking', 'bookings')} value={formatINR(m.cash.amount)} valueTone="green" />
      <Row title="Bank / UPI / card" sub={plural(m.bank.count, 'booking', 'bookings')} value={formatINR(m.bank.amount)} valueTone="green" />
      {m.notSet.count ? (
        <Row
          title="Paid, but cash or bank not marked"
          sub={`${plural(m.notSet.count, 'booking', 'bookings')} marked “Pay after service” — open the booking and pick Cash or UPI`}
          value={formatINR(m.notSet.amount)}
          valueTone="amber"
        />
      ) : null}
      <Row
        title="Still to collect"
        sub={`${plural(m.unpaidCompleted.count, 'completed job', 'completed jobs')} not marked paid (all dates)`}
        value={formatINR(m.unpaidCompleted.amount)}
        valueTone={m.unpaidCompleted.count ? 'red' : undefined}
        onPress={m.unpaidCompleted.count ? () => appPush(adminRoutes.bookingsFiltered({ status: 'completed', paymentStatus: 'unpaid' })) : undefined}
      />
      <Row
        title="Paid out (expenses)"
        sub={`Cash ${formatINR(data.expenses.cash)} · UPI ${formatINR(data.expenses.upi)} · Bank ${formatINR(data.expenses.bank)}`}
        value={formatINR(data.expenses.total)}
        valueTone="red"
        onPress={() => appPush(adminRoutes.expenses)}
      />
    </Section>
  );

  const upcoming = (
    <Section
      title="Upcoming visits"
      hint="Who, which service and when"
      actionLabel="See all"
      onAction={() => appPush(adminRoutes.bookingsFiltered({ status: 'pending,confirmed', from: data.today, to: addDaysKey(data.today, 30) }))}
    >
      {data.upcoming.visits.length === 0 ? (
        <Text style={styles.empty}>No visits booked from today.</Text>
      ) : (
        data.upcoming.visits.map((v) => (
          <Row
            key={v.id}
            title={`${v.date ? dueLabel(v.date, data.today) : ''}${v.slot ? ` · ${v.slot === 'custom' && v.time ? v.time : formatSlotLabel(v.slot)}` : ''} — ${v.serviceName}`}
            sub={[v.customerName, v.customerPhone, v.technicianName ? `Tech: ${v.technicianName}` : 'No technician yet', v.status === 'pending' ? 'To confirm' : undefined]
              .filter(Boolean)
              .join(' · ')}
            onPress={() => appPush(adminRoutes.booking(v.id))}
          />
        ))
      )}
    </Section>
  );

  const leave = (
    <Section title="Technician leave" hint="Approved leave days in this period" actionLabel="Leave" onAction={() => appPush(adminRoutes.leave)}>
      {data.leave.technicians.length === 0 ? (
        <Text style={styles.empty}>No approved leave in this period.</Text>
      ) : (
        data.leave.technicians.map((t) => (
          <Row
            key={t.technicianId}
            title={t.name}
            sub={plural(t.requests, 'leave', 'leaves')}
            value={plural(t.days, 'day', 'days')}
            onPress={() => appPush(adminRoutes.technician(t.technicianId))}
          />
        ))
      )}
    </Section>
  );

  const tools = (
    <Section title="Tools">
      <Tool
        icon={ClipboardList}
        label="Inquiries"
        sub={`${data.inquiries.open} open · ${data.inquiries.followUpsDue} to call back`}
        onPress={() => appPush(adminRoutes.inquiries)}
      />
      <Tool icon={BellRing} label="Reminders" sub={`${data.reminders.open} to do · ${data.reminders.overdue} overdue`} onPress={() => appPush(adminRoutes.reminders)} />
      <Tool icon={Receipt} label="Expenses" sub={`${formatINR(data.expenses.total)} in this period`} onPress={() => appPush(adminRoutes.expenses)} />
      <Tool
        icon={Package}
        label="Material"
        sub={`${plural(data.material.entries, 'entry', 'entries')} · ${plural(data.material.technicians, 'technician', 'technicians')}`}
        onPress={() => appPush(adminRoutes.material)}
      />
    </Section>
  );

  return shell(
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.green} />}
    >
      <DateRangePicker value={rangeValue} onChange={(v) => setRangeValue(v)} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {tiles}
      {wide ? (
        <View style={styles.cols}>
          <View style={styles.col}>
            {money}
            {leave}
          </View>
          <View style={styles.col}>
            {upcoming}
            {tools}
          </View>
        </View>
      ) : (
        <>
          {upcoming}
          {money}
          {tools}
          {leave}
        </>
      )}
    </ScrollView>,
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl * 2 },
  error: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.error, marginTop: spacing.xs },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: spacing.sm },
  tileWrap: { flexGrow: 1, minWidth: 140 },
  cols: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  col: { flex: 1, minWidth: 0 },
  section: { marginTop: spacing.md },
  panel: {
    backgroundColor: colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ui.hairline,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.border,
  },
  rowTitle: { fontFamily: fonts.bodySemi, fontSize: 14, color: ui.text },
  rowSub: { fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17, color: ui.textSecondary, marginTop: 2 },
  rowValue: { fontFamily: fonts.bodyBold, fontSize: 14.5, color: ui.text },
  empty: { fontFamily: fonts.body, fontSize: 13, color: ui.textTertiary, paddingVertical: 14 },
  tool: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.border,
  },
  toolIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: ui.brandSoft, alignItems: 'center', justifyContent: 'center' },
  toolLabel: { fontFamily: fonts.bodySemi, fontSize: 14.5, color: ui.text },
  toolSub: { fontFamily: fonts.body, fontSize: 12.5, color: ui.textSecondary, marginTop: 1 },
});
