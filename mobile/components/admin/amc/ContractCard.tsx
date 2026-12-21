import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CalendarDays, ClipboardList, IndianRupee, Phone, Wrench, type LucideIcon } from 'lucide-react-native';
import { BizPill } from '@/components/admin/business/BizKit';
import { formatINR } from '@/components/charts/chartFormat';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, ui } from '@/constants/theme';
import Toast from 'react-native-toast-message';
import { callPhone, openExternalUrl, whatsAppNumber } from '@/lib/contact';
import type { ContractRow, ContractState } from '@/types/amc';

const STATE_TONE: Record<ContractState, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  expiring: { label: 'Ending soon', tone: 'warning' },
  expired: { label: 'Ended', tone: 'danger' },
  renewed: { label: 'Renewed', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function day(key?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : key ?? '';
}

function money(n: number): string {
  return `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function contractLeft(c: Pick<ContractRow, 'state' | 'daysLeft'>): string {
  if (c.state === 'cancelled') return 'Cancelled';
  if (c.state === 'renewed') return 'Renewed';
  if (c.daysLeft < 0) return `Ended ${-c.daysLeft} ${c.daysLeft === -1 ? 'day' : 'days'} ago`;
  if (c.daysLeft === 0) return 'Ends today';
  return `${c.daysLeft} ${c.daysLeft === 1 ? 'day' : 'days'} left`;
}

/** WhatsApp text asking the client to renew. */
export function sendRenewalReminder(c: ContractRow): void {
  const to = whatsAppNumber(c.clientPhone);
  if (!to) {
    Toast.show({ type: 'error', text1: 'No mobile number on this contract', text2: 'Add the client’s phone with Edit' });
    return;
  }
  const text = [
    `Namaste ${c.clientName},`,
    `Aapka ${c.serviceName} contract (${c.code}) ${day(c.toDate)} ko ${c.daysLeft < 0 ? 'khatam ho gaya hai' : 'khatam ho raha hai'}.`,
    `Renew karne ke liye reply kijiye. Charges: ${formatINR(c.charges)}.`,
    'Dhanyavaad!',
  ].join('\n');
  openExternalUrl(`https://wa.me/${to}?text=${encodeURIComponent(text)}`);
}

function Box({ icon: Icon, label, value, bg, border, ink }: { icon: LucideIcon; label: string; value: string; bg: string; border: string; ink: string }) {
  return (
    <View style={[styles.box, { backgroundColor: bg, borderColor: border }]}>
      <Icon size={18} color={ink} />
      <Text style={styles.boxLabel}>{label}</Text>
      <Text style={[styles.boxValue, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {value}
      </Text>
    </View>
  );
}

/** Expiry-alert style card: client, contract ID, service, phone, charges, from and to dates, View details. */
export function ContractCard({ c, onOpen }: { c: ContractRow; onOpen: () => void }) {
  const state = STATE_TONE[c.state];
  const alert = c.state === 'expiring' || c.state === 'expired';
  return (
    <View style={[styles.card, c.state === 'expired' && styles.cardEnded, c.state === 'expiring' && styles.cardSoon]}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${c.clientName}, ${c.code}, ${state.label}. View details`} style={({ pressed }) => [pressed && styles.pressed]}>
        <View style={styles.head}>
          <View style={styles.icon}>
            <ClipboardList size={22} color={colors.white} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.title} numberOfLines={2}>
              {c.clientName}
            </Text>
            <Text style={styles.sub}>Contract ID: {c.code}</Text>
          </View>
          <StatusBadge label={state.label} tone={state.tone} />
        </View>
        <View style={styles.service}>
          <View style={styles.serviceIcon}>
            <Wrench size={16} color={colors.amberInk} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.boxLabel}>Service name</Text>
            <Text style={styles.serviceName} numberOfLines={2}>
              {c.serviceName.toUpperCase()}
            </Text>
          </View>
        </View>
        <View style={styles.grid}>
          <Box icon={Phone} label="Phone" value={c.clientPhone || '—'} bg="#FFF8E2" border="#F3E0A6" ink={colors.amberInk} />
          <Box icon={IndianRupee} label="Charges" value={money(c.charges)} bg="#EEF8F1" border="#CFE7D6" ink={colors.forest} />
          <Box icon={CalendarDays} label="From date" value={day(c.fromDate)} bg="#FFF3EA" border="#F7D9C2" ink={colors.amberInk} />
          <Box icon={CalendarDays} label="To date" value={day(c.toDate)} bg="#FFFAEF" border="#F3E6C2" ink={colors.amberInk} />
        </View>
        <Text style={styles.meta}>
          {contractLeft(c)} · {c.frequencyLabel} · visits {c.visitsDone}/{c.visitsTotal}
          {c.due > 0 ? ` · ${formatINR(c.due)} due` : ' · paid'}
        </Text>
        <View style={styles.view}>
          <Text style={styles.viewText}>VIEW DETAILS</Text>
        </View>
      </Pressable>
      {alert || c.clientPhone ? (
        <View style={styles.pills}>
          {c.clientPhone ? <BizPill label="Call" onPress={() => callPhone(c.clientPhone!)} /> : null}
          {alert && c.clientPhone ? <BizPill label="WhatsApp renewal" onPress={() => sendRenewalReminder(c)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.85 },
  card: { backgroundColor: colors.white, borderRadius: 22, borderWidth: 1, borderColor: '#F3E6C2', borderTopWidth: 4, borderTopColor: '#7BC48F', padding: 14, marginBottom: 14 },
  cardSoon: { borderTopColor: '#F2C94C' },
  cardEnded: { borderTopColor: '#EB5757' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#F2C94C', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.bodyBold, fontSize: 17, color: ui.text },
  sub: { fontFamily: fonts.body, fontSize: 13, color: ui.textSecondary, marginTop: 2 },
  service: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, borderWidth: 1, borderColor: '#F3E6C2', backgroundColor: '#FFFDF6', borderRadius: 14, padding: 12 },
  serviceIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#FFF3D6', alignItems: 'center', justifyContent: 'center' },
  serviceName: { fontFamily: fonts.bodyBold, fontSize: 14.5, color: colors.amberInk, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
  box: { flexBasis: '46%', flexGrow: 1, borderWidth: 1, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center', gap: 3 },
  boxLabel: { fontFamily: fonts.body, fontSize: 12, color: ui.textSecondary },
  boxValue: { fontFamily: fonts.bodyBold, fontSize: 15 },
  meta: { fontFamily: fonts.body, fontSize: 12.5, color: ui.textSecondary, marginTop: 10 },
  view: { marginTop: 10, borderRadius: 14, backgroundColor: '#F2C94C', paddingVertical: 12, alignItems: 'center' },
  viewText: { fontFamily: fonts.bodyBold, fontSize: 14, letterSpacing: 1, color: colors.white },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
});
