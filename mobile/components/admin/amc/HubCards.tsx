import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { ClockButton } from '@/components/admin/amc/CrmBits';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { appPush, type RouteInput } from '@/lib/routes';
import { useStaleFocusRefresh } from '@/lib/useStaleFocusRefresh';
import type { AmcHub } from '@/types/amc';

/**
 * Pieces shared by the Reminders hub and Quick actions pages: the greeting hero (with Clock in),
 * the "Active reminders · 6 types" style section title, and the big tinted link cards with a count badge.
 */

export type HubTone = { bg: string; border: string; ink: string; badge: string };

export const HUB_TONES = {
  gold: { bg: '#FFFBEF', border: '#F5E3AE', ink: '#C98A0C', badge: '#F2B01E' },
  blue: { bg: '#F4F8FF', border: '#D6E3FA', ink: '#2F80ED', badge: '#2F80ED' },
  orange: { bg: '#FFF8F0', border: '#F8DDBC', ink: '#E08A1E', badge: '#F2994A' },
  violet: { bg: '#F7F5FF', border: '#E0DAFB', ink: '#6C4FD6', badge: '#7B61FF' },
  pink: { bg: '#FFF5F8', border: '#F7D2DF', ink: '#D6336C', badge: '#E64980' },
  red: { bg: '#FFF5F4', border: '#F7D3CF', ink: '#D9483B', badge: '#E5483A' },
  green: { bg: '#F3FBF5', border: '#CDEBD5', ink: '#1E8E4A', badge: '#27A55A' },
  teal: { bg: '#F1FAFA', border: '#C8E9E8', ink: '#13827F', badge: '#14A3A0' },
} satisfies Record<string, HubTone>;

/** Counts for the hub pages (GET /admin/amc/hub), refreshed when the screen comes back into focus. */
export function useAmcHub(errorText: string) {
  const [data, setData] = useState<AmcHub | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data: res } = await api.get<AmcHub>('/admin/amc/hub', { ...screenLoadConfig, skipCache: true });
      setData(res);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, errorText));
    }
  }, [errorText]);

  useEffect(() => {
    void load();
  }, [load]);
  useStaleFocusRefresh(() => load(), 15_000);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  return { data, error, refreshing, load, refresh };
}

/** `1 contract`, `3 contracts` — keeps the card text grammatical. */
export function pl(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function greeting(): string {
  const h = Number(new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function HubHero({ icon: Icon, title, sub }: { icon: LucideIcon; title: string; sub: string }) {
  return (
    <View style={styles.hero}>
      <View style={styles.flex}>
        <View style={styles.heroRow}>
          <Icon size={20} color="#C98A0C" />
          <Text style={styles.heroHello}>{greeting()}</Text>
        </View>
        <Text style={styles.heroTitle}>{title}</Text>
        <Text style={styles.heroSub}>{sub}</Text>
      </View>
      <ClockButton variant="bar" />
    </View>
  );
}

export function HubSection({ title, pill }: { title: string; pill: string }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.section}>{title}</Text>
      <Text style={styles.pill}>{pill}</Text>
    </View>
  );
}

/** Lays cards out one per row on a phone, two per row on a wide browser. */
export function HubGrid({ wide, children }: { wide: boolean; children: ReactNode[] }) {
  return (
    <View style={[styles.grid, wide && styles.gridWide]}>
      {children.map((child, i) => (
        <View key={i} style={wide ? styles.half : undefined}>
          {child}
        </View>
      ))}
      {/* Odd number of cards on a wide screen: an empty half keeps the last card the same size as the rest. */}
      {wide && children.length % 2 === 1 ? <View style={styles.half} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" /> : null}
    </View>
  );
}

export function HubCard({
  icon: Icon,
  title,
  count,
  lead,
  desc,
  tone,
  href,
}: {
  icon: LucideIcon;
  title: string;
  /** Badge next to the title; leave out for a plain link. */
  count?: number;
  lead: string;
  desc: string;
  tone: HubTone;
  href: RouteInput;
}) {
  return (
    <Pressable
      onPress={() => appPush(href)}
      accessibilityRole="button"
      accessibilityLabel={count === undefined ? `${title}. ${lead}` : `${title}, ${count}. ${lead}`}
      style={({ pressed }) => [styles.card, { backgroundColor: tone.bg, borderColor: tone.border }, pressed && styles.pressed]}
    >
      <View style={[styles.icon, { borderColor: tone.border }]}>
        <Icon size={26} color={tone.ink} strokeWidth={2.2} />
      </View>
      <View style={styles.flex}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          {count !== undefined ? (
            <View style={[styles.badge, { backgroundColor: tone.badge }]}>
              <Text style={styles.badgeText}>{count}</Text>
            </View>
          ) : null}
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

export const hubStyles = StyleSheet.create({
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl * 2, paddingTop: spacing.sm },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
});

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.8 },
  hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14, borderRadius: 24, borderWidth: 1, borderColor: '#F5E3AE', backgroundColor: '#FFF9EA', padding: 20 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroHello: { fontFamily: fonts.bodySemi, fontSize: 16, color: ui.text },
  heroTitle: { fontFamily: fonts.bodyBold, fontSize: 30, color: ui.text, marginTop: 6 },
  heroSub: { fontFamily: fonts.body, fontSize: 14, color: ui.textSecondary, marginTop: 4 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.lg, marginBottom: spacing.sm },
  section: { fontFamily: fonts.bodyBold, fontSize: 21, color: ui.text },
  pill: { fontFamily: fonts.bodySemi, fontSize: 12.5, color: '#C98A0C', backgroundColor: '#FFF6DA', borderWidth: 1, borderColor: '#F5E3AE', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, overflow: 'hidden' },
  grid: { gap: 14 },
  gridWide: { flexDirection: 'row', flexWrap: 'wrap' },
  half: { flexBasis: '48%', flexGrow: 1 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderRadius: 22, padding: 16 },
  icon: { width: 62, height: 62, borderRadius: 18, borderWidth: 1, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { fontFamily: fonts.bodyBold, fontSize: 18, color: ui.text },
  badge: { minWidth: 26, height: 24, borderRadius: 12, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.white },
  lead: { fontFamily: fonts.bodySemi, fontSize: 14, marginTop: 4 },
  desc: { fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17, color: ui.textSecondary, marginTop: 3 },
  go: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
