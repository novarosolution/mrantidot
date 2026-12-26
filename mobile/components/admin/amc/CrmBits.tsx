import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { LogIn, LogOut } from 'lucide-react-native';
import { formatINRShort as formatINRCompact } from '@/components/charts/chartFormat';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { haptic } from '@/lib/motion';
import { adminRoutes, appPush, type RouteInput } from '@/lib/routes';
import { useWideWebLayout } from '@/lib/webAdmin';
import type { AmcHub, ClockState } from '@/types/amc';

/** One clock state for every Clock button on screen (top bar, page hero, dashboard), so they never disagree. */
let clockShared: ClockState | null = null;
const clockListeners = new Set<(s: ClockState | null) => void>();
function setClockShared(s: ClockState | null) {
  clockShared = s;
  clockListeners.forEach((fn) => fn(s));
}

/** Clock in / out for the signed-in admin. Sits in the page flow (desktop top bar, phone dashboard), never over the cards. */
export function ClockButton({ variant }: { variant: 'bar' | 'inline' }) {
  const wide = useWideWebLayout();
  const [state, setState] = useState<ClockState | null>(clockShared);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    clockListeners.add(setState);
    return () => {
      clockListeners.delete(setState);
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<ClockState>('/admin/amc/clock', { ...screenLoadConfig, skipCache: true, skipErrorToast: true });
      setClockShared(data);
    } catch {
      // Keep what the other Clock buttons already know.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (variant === 'inline' && wide) return null;

  const clockedIn = Boolean(state?.clockedIn);
  const label = !state ? 'Clock in' : clockedIn ? `Clock out${state.attendance.inTime ? ` · ${state.attendance.inTime}` : ''}` : 'Clock in';

  const press = async () => {
    if (busy || !state) return;
    setBusy(true);
    try {
      const { data } = await api.post<ClockState>('/admin/amc/clock', { action: clockedIn ? 'out' : 'in' }, { skipErrorToast: true });
      setClockShared(data);
      haptic('success');
      Toast.show({
        type: 'success',
        text1: data.clockedIn ? `Clocked in at ${data.attendance.inTime}` : `Clocked out at ${data.attendance.outTime}`,
      });
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not update attendance') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Pressable
      onPress={() => void press()}
      disabled={busy || !state}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.clock,
        variant === 'inline' && styles.clockInline,
        clockedIn && styles.clockOn,
        pressed && styles.pressed,
      ]}
    >
      {clockedIn ? <LogOut size={15} color={colors.white} strokeWidth={2.4} /> : <LogIn size={15} color={colors.forest} strokeWidth={2.4} />}
      <Text style={[styles.clockText, clockedIn && styles.clockTextOn]} numberOfLines={1}>
        {busy ? 'Saving…' : label}
      </Text>
    </Pressable>
  );
}

/**
 * Renewals, money still due, open support calls and visits — the counts behind the reminders hub.
 * `extended` (dashboard) adds customers, new customers, closed calls this month and active contracts.
 */
export function CrmStrip({ extended }: { extended?: boolean } = {}) {
  const [hub, setHub] = useState<AmcHub | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get<AmcHub>('/admin/amc/hub', { ...screenLoadConfig, skipErrorToast: true })
      .then(({ data }) => {
        if (live) setHub(data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!hub) return null;

  const extra: { key: string; label: string; value: string; hint: string; href: RouteInput }[] = extended
    ? [
        {
          key: 'revenue-all',
          label: 'Total revenue',
          value: formatINRCompact(hub.allTime.revenue),
          hint: `All time · ${hub.allTime.completedJobs} ${hub.allTime.completedJobs === 1 ? 'job' : 'jobs'} done, incl. GST`,
          href: adminRoutes.reports,
        },
        {
          key: 'bookings-all',
          label: 'Total bookings',
          value: String(hub.allTime.bookings),
          hint: 'All time · every status',
          href: adminRoutes.bookings,
        },
        {
          key: 'customers',
          label: 'Customer base',
          value: String(hub.customers.total),
          hint: `${hub.customers.newMonth} new this month`,
          href: adminRoutes.customers,
        },
        {
          key: 'contracts',
          label: 'Active contracts',
          value: String(hub.contracts.active),
          hint: 'Contracts running now',
          href: { pathname: adminRoutes.contracts, params: { state: 'active' } },
        },
        {
          key: 'closed',
          label: 'Closed calls',
          value: String(hub.support.closedMonth),
          hint: `This month · ${hub.support.openedMonth} received`,
          href: adminRoutes.support,
        },
      ]
    : [];
  const tiles: { key: string; label: string; value: string; hint: string; href: RouteInput }[] = [
    ...extra,
    {
      key: 'renewals',
      label: 'Renewals',
      value: String(hub.renewals.total),
      hint: hub.renewals.total ? `${hub.renewals.expiring} ending soon · ${hub.renewals.expired} ended` : 'No contracts ending soon',
      href: adminRoutes.contracts,
    },
    {
      key: 'payments',
      label: 'Payments',
      value: formatINRCompact(hub.payments.due),
      hint: hub.payments.count ? `${hub.payments.count} still to collect` : 'Nothing outstanding',
      href:
        hub.payments.jobs === 0 && hub.payments.contracts > 0
          ? { pathname: adminRoutes.outstanding, params: { source: 'contracts' } }
          : adminRoutes.outstanding,
    },
    {
      key: 'support',
      label: 'Support',
      value: String(hub.support.open),
      hint: hub.support.open ? 'Open calls' : 'No open calls',
      href: adminRoutes.support,
    },
    {
      key: 'visits',
      label: 'Visits',
      value: String(hub.service.contractVisits),
      hint: hub.service.overdue ? `${hub.service.overdue} overdue` : 'Contract visits due',
      href: { pathname: adminRoutes.contracts, params: { tab: 'visits' } },
    },
  ];

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} style={styles.scroll}>
      {tiles.map((tile) => (
        <Pressable
          key={tile.key}
          onPress={() => appPush(tile.href)}
          accessibilityRole="button"
          accessibilityLabel={`${tile.label}, ${tile.value}. ${tile.hint}`}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <Text style={styles.tileValue}>{tile.value}</Text>
          <Text style={styles.tileLabel}>{tile.label}</Text>
          <Text style={styles.tileHint} numberOfLines={2}>
            {tile.hint}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  clock: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: ui.border,
    backgroundColor: colors.white,
    maxWidth: 210,
  },
  clockInline: { alignSelf: 'flex-start', marginHorizontal: spacing.md, marginTop: spacing.sm },
  clockOn: { backgroundColor: colors.forest, borderColor: colors.forest },
  clockText: { fontFamily: fonts.bodySemi, fontSize: 13, color: colors.forest, flexShrink: 1 },
  clockTextOn: { color: colors.white },
  scroll: { flexGrow: 0, marginTop: spacing.sm },
  row: { paddingHorizontal: spacing.md, gap: 10 },
  tile: {
    width: 168,
    minHeight: 92,
    borderRadius: 16,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: ui.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  tileValue: { fontFamily: fonts.displayExtra, fontSize: 20, color: ui.text },
  tileLabel: { fontFamily: fonts.bodySemi, fontSize: 13, color: colors.forest, marginTop: 2 },
  tileHint: { fontFamily: fonts.body, fontSize: 12, lineHeight: 16, color: ui.textSecondary, marginTop: 2 },
  pressed: { opacity: 0.86 },
});
