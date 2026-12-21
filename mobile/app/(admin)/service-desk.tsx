import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CalendarClock, ChevronRight, ClipboardCheck, FileCheck2, FileText, Headset, IndianRupee, ReceiptText, type LucideIcon } from 'lucide-react-native';
import { formatINR, formatIndianNumber } from '@/components/charts/chartFormat';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { ListEmptyRetry } from '@/components/ui/ListEmptyRetry';
import { Spinner } from '@/components/ui/Spinner';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { adminRoutes, appPush } from '@/lib/routes';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import { useWideWebLayout } from '@/lib/webAdmin';
import type { AmcHub } from '@/types/amc';
import type { ServiceDesk } from '@/types/office';

type Tone = { bg: string; border: string; ink: string; badge: string };
const TONES: Record<'blue' | 'green' | 'red' | 'amber' | 'violet', Tone> = {
  blue: { bg: '#F3F7FF', border: '#D5E2FB', ink: '#2F6BD8', badge: '#2F6BD8' },
  green: { bg: '#F1FAF5', border: '#CDEBD9', ink: '#1E8E5A', badge: '#1E9E63' },
  red: { bg: '#FFF5F4', border: '#F7D3CF', ink: '#D9483B', badge: '#E5483A' },
  amber: { bg: '#FFFAEE', border: '#F6E2AE', ink: '#B7791F', badge: '#E59E0B' },
  violet: { bg: '#F6F5FF', border: '#DEDAFB', ink: '#5B4FD6', badge: '#5B4FD6' },
};

function DeskCard({
  icon: Icon,
  title,
  count,
  lead,
  desc,
  tone,
  onPress,
}: {
  icon: LucideIcon;
  title: string;
  count: string;
  lead: string;
  desc: string;
  tone: Tone;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${count}. ${lead}`}
      style={({ pressed }) => [styles.card, { backgroundColor: tone.bg, borderColor: tone.border }, pressed && styles.pressed]}
    >
      <View style={[styles.icon, { borderColor: tone.border }]}>
        <Icon size={24} color={tone.ink} strokeWidth={2.2} />
      </View>
      <View style={styles.flex}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          <View style={[styles.badge, { backgroundColor: tone.badge }]}>
            <Text style={styles.badgeText}>{count}</Text>
          </View>
        </View>
        <Text style={[styles.lead, { color: tone.ink }]}>{lead}</Text>
        <Text style={styles.desc}>{desc}</Text>
      </View>
      <View style={[styles.go, { backgroundColor: tone.border }]}>
        <ChevronRight size={18} color={tone.ink} strokeWidth={2.4} />
      </View>
    </Pressable>
  );
}

export default function AdminServiceDeskScreen() {
  const wide = useWideWebLayout();
  const [data, setData] = useState<ServiceDesk | null>(null);
  const [hub, setHub] = useState<AmcHub | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [desk, hubRes] = await Promise.all([
        api.get<ServiceDesk>('/admin/office/desk', { ...screenLoadConfig, skipCache: true }),
        api.get<AmcHub>('/admin/amc/hub', { ...screenLoadConfig, skipCache: true, skipErrorToast: true }).catch(() => null),
      ]);
      setData(desk.data);
      setHub(hubRes?.data ?? null);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load the services desk'));
    }
  }, []);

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

  return (
    <AdminListShell title="Services" subtitle="Assign, close and audit jobs · bills and invoices" backFallback={adminRoutes.team}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}>
        {!data ? (
          error ? (
            <ListEmptyRetry message={error} onRetry={() => void load()} />
          ) : (
            <View style={styles.loading}>
              <Spinner />
            </View>
          )
        ) : (
          <View style={[styles.grid, wide && styles.gridWide]}>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={FileText}
                title="Service manage"
                count={formatIndianNumber(data.manage.open)}
                lead="Assign & manage services"
                desc={`${data.manage.unassigned} waiting for a technician · ${data.manage.today} ${data.manage.today === 1 ? 'visit' : 'visits'} today`}
                tone={TONES.blue}
                onPress={() => appPush(adminRoutes.bookingsFiltered({ status: 'pending,confirmed,in_progress,awaiting_verification' }))}
              />
            </View>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={FileCheck2}
                title="Closed services"
                count={formatIndianNumber(data.closed.total)}
                lead="Completed & verified"
                desc={`${data.closed.today} closed today · every job finished with the customer’s code`}
                tone={TONES.green}
                onPress={() => appPush(adminRoutes.bookingsFiltered({ status: 'completed' }))}
              />
            </View>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={ClipboardCheck}
                title="Audit report"
                count={formatIndianNumber(data.audits.total)}
                lead="Generate audit report"
                desc={`${data.audits.submitted} submitted · ${data.audits.draft} ${data.audits.draft === 1 ? 'draft' : 'drafts'} · print or PDF for the client`}
                tone={TONES.red}
                onPress={() => appPush(adminRoutes.audits)}
              />
            </View>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={CalendarClock}
                title="Expiry alerts"
                count={formatIndianNumber(hub?.renewals.total ?? 0)}
                lead={hub?.renewals.expired && !hub.renewals.expiring ? 'Ended, not renewed' : 'Contracts ending soon'}
                desc={
                  hub
                    ? `${hub.renewals.expiring} ending in ${hub.soonDays} days · ${hub.renewals.expired} ended, not renewed`
                    : 'Annual services, renew the ones that end, and see what is still unpaid'
                }
                tone={TONES.amber}
                onPress={() => appPush(adminRoutes.contracts)}
              />
            </View>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={Headset}
                title="Support calls"
                count={formatIndianNumber(hub?.support.open ?? 0)}
                lead="Open complaints"
                desc="Log a complaint or a re-treatment and close it when the visit is done"
                tone={TONES.red}
                onPress={() => appPush(adminRoutes.support)}
              />
            </View>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={IndianRupee}
                title="Payment outstanding"
                count={formatIndianNumber(hub ? hub.payments.count : data.outstanding.count)}
                lead={`${formatINR(hub ? hub.payments.due : data.outstanding.due)} to collect`}
                desc={
                  hub
                    ? `${hub.payments.jobs} job bill${hub.payments.jobs === 1 ? '' : 's'} · ${hub.payments.contracts} contract${hub.payments.contracts === 1 ? '' : 's'} · record part payments · WhatsApp reminder`
                    : 'Total bill, paid and outstanding · record part payments · WhatsApp reminder'
                }
                tone={TONES.amber}
                onPress={() =>
                  appPush(
                    hub && hub.payments.jobs === 0 && hub.payments.contracts > 0
                      ? { pathname: adminRoutes.outstanding, params: { source: 'contracts' } }
                      : adminRoutes.outstanding,
                  )
                }
              />
            </View>
            <View style={wide ? styles.half : undefined}>
              <DeskCard
                icon={ReceiptText}
                title="Invoice management"
                count="GST"
                lead="GST & Non-GST invoices"
                desc="Today’s invoices or any date range · download from the booking"
                tone={TONES.violet}
                onPress={() => appPush(adminRoutes.invoices)}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl * 2, paddingTop: spacing.sm },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  grid: { gap: 14 },
  gridWide: { flexDirection: 'row', flexWrap: 'wrap' },
  half: { flexBasis: '48%', flexGrow: 1 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderRadius: 22, padding: 16 },
  icon: { width: 60, height: 60, borderRadius: 18, borderWidth: 1, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { fontFamily: fonts.bodyBold, fontSize: 18, color: ui.text },
  badge: { minWidth: 26, height: 24, borderRadius: 12, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.white },
  lead: { fontFamily: fonts.bodySemi, fontSize: 14, marginTop: 4 },
  desc: { fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17, color: ui.textSecondary, marginTop: 3 },
  go: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
