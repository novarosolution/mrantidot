import { CalendarDays, Search, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { addDaysKey, formatDayKey, istTodayKey } from '@/components/admin/DateRangePicker';
import { InlineCalendar } from '@/components/admin/InlineCalendar';
import { AdminFilterChips } from '@/components/kit/AdminPageKit';
import { initials } from '@/components/kit/format';
import { Button } from '@/components/ui/Button';
import { SheetModal } from '@/components/ui/SheetModal';
import { Spinner } from '@/components/ui/Spinner';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, formField, spacing, typeScale, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { haptic } from '@/lib/motion';
import type { ExpenseCategory, ExpenseMode, InquirySource, InquiryStatus, MaterialUnit } from '@/types/business';
import type { User } from '@/types/api';

/* ------------------------------------------------------------------ */
/* Labels                                                              */
/* ------------------------------------------------------------------ */

export const INQUIRY_SOURCE_LABELS: Record<InquirySource, string> = {
  call: 'Phone call',
  whatsapp: 'WhatsApp',
  walk_in: 'Walk-in',
  website: 'Website',
  reference: 'Reference',
  other: 'Other',
};

export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = {
  new: 'New',
  follow_up: 'Follow up',
  converted: 'Booked',
  lost: 'Lost',
};

export const INQUIRY_STATUS_TONES: Record<InquiryStatus, BadgeTone> = {
  new: 'info',
  follow_up: 'warning',
  converted: 'success',
  lost: 'neutral',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  material: 'Chemical / material',
  fuel: 'Fuel & travel',
  salary: 'Salary / advance',
  rent: 'Rent',
  bills: 'Bills (light, phone)',
  equipment: 'Equipment',
  marketing: 'Marketing',
  other: 'Other',
};

export const EXPENSE_MODE_LABELS: Record<ExpenseMode, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank' };

export const MATERIAL_UNIT_LABELS: Record<MaterialUnit, string> = {
  ml: 'ml',
  l: 'litre',
  g: 'gram',
  kg: 'kg',
  pcs: 'pcs',
  bottle: 'bottle',
  packet: 'packet',
  box: 'box',
  can: 'can',
};

export const MATERIAL_UNITS: MaterialUnit[] = ['ml', 'l', 'g', 'kg', 'pcs', 'bottle', 'packet', 'box', 'can'];

/** "2.5 litre", "3 pcs". */
export function qtyLabel(quantity: number, unit: MaterialUnit): string {
  const n = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 100) / 100);
  return `${n} ${MATERIAL_UNIT_LABELS[unit] ?? unit}`;
}

/** "Today", "Tomorrow", "Yesterday" or "Mon, 8 Dec". */
export function dueLabel(key: string, today: string = istTodayKey()): string {
  if (key === today) return 'Today';
  if (key === addDaysKey(today, 1)) return 'Tomorrow';
  if (key === addDaysKey(today, -1)) return 'Yesterday';
  return formatDayKey(key, key.slice(0, 4) !== today.slice(0, 4));
}

/** "14:30" → "2:30 PM". */
export function timeLabel(hhmm?: string): string {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/* ------------------------------------------------------------------ */
/* Phone card                                                          */
/* ------------------------------------------------------------------ */

export function BizCard({
  title,
  sub,
  meta,
  amount,
  amountSub,
  badge,
  onPress,
  accessibilityLabel,
  footer,
  muted,
}: {
  title: string;
  sub?: string;
  meta?: string;
  amount?: string;
  amountSub?: string;
  badge?: { label: string; tone: BadgeTone };
  onPress?: () => void;
  accessibilityLabel?: string;
  footer?: ReactNode;
  muted?: boolean;
}) {
  return (
    <View style={[styles.card, muted && styles.cardMuted]}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={accessibilityLabel ?? title}
        style={({ pressed }) => [styles.cardMain, pressed && styles.pressed]}
      >
        <View style={styles.flex}>
          <Text style={[styles.cardTitle, muted && styles.cardTitleMuted]} numberOfLines={2}>
            {title}
          </Text>
          {sub ? (
            <Text style={styles.cardSub} numberOfLines={2}>
              {sub}
            </Text>
          ) : null}
          {meta ? (
            <Text style={styles.cardMeta} numberOfLines={2}>
              {meta}
            </Text>
          ) : null}
        </View>
        <View style={styles.cardRight}>
          {amount ? <Text style={styles.cardAmount}>{amount}</Text> : null}
          {amountSub ? <Text style={styles.cardMeta}>{amountSub}</Text> : null}
          {badge ? <StatusBadge label={badge.label} tone={badge.tone} /> : null}
        </View>
      </Pressable>
      {footer ? <View style={styles.cardFooter}>{footer}</View> : null}
    </View>
  );
}

/** Small outlined pill button for card footers and table cells. */
export function BizPill({ label, onPress, tone = 'default' }: { label: string; onPress: () => void; tone?: 'default' | 'strong' }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.pill, tone === 'strong' && styles.pillStrong, pressed && styles.pressed]}
    >
      <Text style={[styles.pillText, tone === 'strong' && styles.pillTextStrong]}>{label}</Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Add / edit sheet                                                    */
/* ------------------------------------------------------------------ */

export function BizSheet({
  visible,
  title,
  subtitle,
  onClose,
  busy,
  canSave,
  saveLabel = 'Save',
  onSave,
  onDelete,
  children,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  busy: boolean;
  canSave: boolean;
  saveLabel?: string;
  onSave: () => void;
  /** Shown when editing. */
  onDelete?: () => void;
  children: ReactNode;
}) {
  return (
    <SheetModal
      visible={visible}
      onClose={() => (busy ? undefined : onClose())}
      dialogWidth={540}
      keyboardAvoiding
      header={
        <View style={styles.head}>
          <Text style={styles.headTitle}>{title}</Text>
          {subtitle ? (
            <Text style={styles.headSub} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      }
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {children}
        <View style={styles.actions}>
          {onDelete ? (
            <Button title="Delete" variant="dangerOutline" size="md" fullWidth={false} style={styles.btnDelete} disabled={busy} onPress={onDelete} />
          ) : null}
          <View style={styles.flex} />
          <Button title="Cancel" variant="outline" size="md" fullWidth={false} style={styles.btn} disabled={busy} onPress={onClose} />
          <Button
            title={saveLabel}
            variant="premium"
            size="md"
            fullWidth={false}
            style={styles.btn}
            loading={busy}
            disabled={!canSave || busy}
            onPress={onSave}
          />
        </View>
      </ScrollView>
    </SheetModal>
  );
}

/* ------------------------------------------------------------------ */
/* Form fields                                                         */
/* ------------------------------------------------------------------ */

export function BizField({
  label,
  value,
  onChangeText,
  placeholder,
  multiline,
  keyboardType,
  maxLength,
  hint,
  autoCapitalize = 'sentences',
  prefix,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  keyboardType?: KeyboardTypeOptions;
  maxLength?: number;
  hint?: string;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  prefix?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.block}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputWrap, multiline && styles.inputWrapMulti, focused && styles.inputWrapFocused]}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          value={value}
          onChangeText={(t) => onChangeText(maxLength ? t.slice(0, maxLength) : t)}
          placeholder={placeholder}
          placeholderTextColor={ui.textTertiary}
          style={[styles.input, multiline && styles.inputMulti]}
          multiline={multiline}
          keyboardType={keyboardType}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize}
          accessibilityLabel={label}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function BizChoice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
}) {
  return (
    <View style={styles.block}>
      <Text style={styles.label}>{label}</Text>
      <AdminFilterChips chips={options} selected={value} onSelect={onChange} />
    </View>
  );
}

/** Day picker: quick chips plus a calendar. `past` / `future` limit the range (days from today). */
export function BizDateField({
  label,
  value,
  onChange,
  past = 365,
  future = 0,
  optional,
}: {
  label: string;
  value: string;
  onChange: (key: string) => void;
  past?: number;
  future?: number;
  /** Shows a "None" chip that clears the date. */
  optional?: boolean;
}) {
  const today = istTodayKey();
  const [open, setOpen] = useState(false);
  const quick = useMemo(() => {
    const list: { key: string; label: string }[] = [];
    if (optional) list.push({ key: '', label: 'None' });
    if (past > 0) list.push({ key: addDaysKey(today, -1), label: 'Yesterday' });
    list.push({ key: today, label: 'Today' });
    if (future > 0) list.push({ key: addDaysKey(today, 1), label: 'Tomorrow' });
    if (future >= 7) list.push({ key: addDaysKey(today, 7), label: 'In a week' });
    if (future >= 30) list.push({ key: addDaysKey(today, 30), label: 'In a month' });
    return list;
  }, [today, past, future, optional]);
  const isQuick = quick.some((q) => q.key === value);
  return (
    <View style={styles.block}>
      <Text style={styles.label}>{label}</Text>
      <AdminFilterChips
        chips={[...quick, { key: '__pick', label: !isQuick && value ? formatDayKey(value, true) : 'Pick a date' }]}
        selected={isQuick ? value : value ? '__pick' : ''}
        onSelect={(key) => {
          if (key === '__pick') setOpen((o) => !o);
          else {
            onChange(key);
            setOpen(false);
          }
        }}
      />
      {open ? (
        <View style={styles.calendar}>
          <InlineCalendar
            mode="single"
            value={{ from: value || undefined }}
            onChange={(v) => {
              if (v.from) {
                onChange(v.from);
                setOpen(false);
              }
            }}
            min={addDaysKey(today, -past)}
            max={addDaysKey(today, future)}
          />
        </View>
      ) : value ? (
        <View style={styles.dateLine}>
          <CalendarDays size={14} color={ui.textSecondary} strokeWidth={2.2} />
          <Text style={styles.hint}>{formatDayKey(value, true)}</Text>
        </View>
      ) : null}
    </View>
  );
}

export type TechPick = { id: string; name: string };

/** Search and pick an active technician (GET /admin/technicians?status=active). */
export function TechnicianField({ value, onChange }: { value: TechPick | null; onChange: (t: TechPick | null) => void }) {
  const [roster, setRoster] = useState<User[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    setError(null);
    api
      .get<{ technicians: User[] }>('/admin/technicians', { ...screenLoadConfig, params: { status: 'active' } })
      .then(({ data }) => setRoster(data.technicians))
      .catch((err) => setError(getApiErrorMessage(err, 'Could not load technicians')));
  }, []);

  useEffect(() => {
    if (!value && roster === null) load();
  }, [value, roster, load]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return (roster ?? [])
      .filter((t) => !q || t.name.toLowerCase().includes(q) || (digits.length >= 3 && (t.phone ?? '').includes(digits)))
      .slice(0, 8);
  }, [roster, query]);

  return (
    <View style={styles.block}>
      <Text style={styles.label}>Technician</Text>
      {value ? (
        <View style={styles.techChosen}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(value.name)}</Text>
          </View>
          <Text style={styles.techName} numberOfLines={1}>
            {value.name}
          </Text>
          <Pressable onPress={() => onChange(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Pick another technician">
            <Text style={styles.link}>Change</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.search}>
            <Search size={16} color={ui.textTertiary} strokeWidth={2.2} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search name or phone"
              placeholderTextColor={ui.textTertiary}
              style={styles.searchInput}
              autoCorrect={false}
              autoCapitalize="none"
              accessibilityLabel="Search technicians"
              onSubmitEditing={() => {
                if (matches[0]) onChange({ id: matches[0].id, name: matches[0].name });
              }}
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                <X size={15} color={ui.textTertiary} strokeWidth={2.4} />
              </Pressable>
            ) : null}
          </View>
          {error ? (
            <Pressable onPress={load} accessibilityRole="button" style={styles.retry}>
              <Text style={styles.errorText}>{error} · Tap to retry</Text>
            </Pressable>
          ) : roster === null ? (
            <View style={styles.loading}>
              <Spinner />
            </View>
          ) : matches.length === 0 ? (
            <Text style={styles.hint}>{roster.length ? 'No technician matches' : 'No active technicians yet'}</Text>
          ) : (
            matches.map((t) => (
              <Pressable
                key={t.id}
                onPress={() => {
                  haptic('select');
                  onChange({ id: t.id, name: t.name });
                }}
                style={({ pressed }) => [styles.techRow, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Pick ${t.name}`}
              >
                <View style={styles.avatarSm}>
                  <Text style={styles.avatarText}>{initials(t.name)}</Text>
                </View>
                <View style={styles.flex}>
                  <Text style={styles.techName} numberOfLines={1}>
                    {t.name}
                  </Text>
                  <Text style={styles.techMeta} numberOfLines={1}>
                    {[t.city, t.phone].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </>
      )}
    </View>
  );
}

/** Tappable suggestion chips under a text field (e.g. material names used before). */
export function SuggestionChips({ items, onPick }: { items: string[]; onPick: (value: string) => void }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.suggestRow}>
      {items.map((s) => (
        <Pressable
          key={s}
          onPress={() => onPick(s)}
          style={({ pressed }) => [styles.suggest, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Use ${s}`}
        >
          <Text style={styles.suggestText} numberOfLines={1}>
            {s}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A labelled number tile for summary rows (overview, list headers). */
export function BizStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'green' | 'amber' | 'red' | 'sky' }) {
  return (
    <View style={styles.stat}>
      <Text
        style={[
          styles.statValue,
          tone === 'green' && { color: colors.forest },
          tone === 'amber' && { color: colors.amberInk },
          tone === 'red' && { color: colors.error },
          tone === 'sky' && { color: colors.sky },
        ]}
        numberOfLines={1}
      >
        {value}
      </Text>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
      {sub ? (
        <Text style={styles.statSub} numberOfLines={2}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ui.hairline,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  cardMuted: { backgroundColor: ui.surfaceMuted },
  cardMain: { flexDirection: 'row', gap: spacing.sm, padding: 14 },
  cardTitle: { fontFamily: fonts.bodySemi, fontSize: 15, lineHeight: 20, color: ui.text },
  cardTitleMuted: { color: ui.textSecondary, textDecorationLine: 'line-through' },
  cardSub: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: ui.textSecondary, marginTop: 2 },
  cardMeta: { fontFamily: fonts.body, fontSize: 12, lineHeight: 16, color: ui.textTertiary, marginTop: 3 },
  cardRight: { alignItems: 'flex-end', gap: 4 },
  cardAmount: { fontFamily: fonts.bodyBold, fontSize: 15.5, color: ui.text },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  pill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ui.border,
    backgroundColor: colors.white,
  },
  pillStrong: { backgroundColor: colors.forest, borderColor: colors.forest },
  pillText: { fontFamily: fonts.bodySemi, fontSize: 12.5, color: colors.forest },
  pillTextStrong: { color: colors.white },
  head: { paddingHorizontal: spacing.md + 4, paddingTop: 4, paddingBottom: 4 },
  headTitle: { ...typeScale.section, fontSize: 19, lineHeight: 25, color: ui.text },
  headSub: { ...typeScale.caption, marginTop: 4, color: ui.textSecondary },
  scroll: { maxHeight: 640 },
  body: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, paddingTop: spacing.xs },
  block: { marginTop: spacing.md },
  label: { ...typeScale.captionStrong, color: ui.text, marginBottom: 6 },
  hint: { ...typeScale.caption, color: ui.textSecondary, marginTop: 4 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ui.border,
    backgroundColor: colors.white,
  },
  inputWrapMulti: { alignItems: 'flex-start', paddingVertical: 10 },
  inputWrapFocused: { borderColor: formField.borderFocus, backgroundColor: formField.bgFocus },
  prefix: { fontFamily: fonts.bodySemi, fontSize: 15, color: ui.textSecondary, marginRight: 6 },
  input: { flex: 1, fontFamily: fonts.body, fontSize: 15, color: ui.text, paddingVertical: 10 },
  inputMulti: { minHeight: 64, maxHeight: 140, paddingVertical: 0, textAlignVertical: 'top' },
  calendar: { marginTop: spacing.sm },
  dateLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  btn: { minWidth: 110 },
  btnDelete: { minWidth: 90 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ui.border,
    backgroundColor: colors.white,
    marginBottom: spacing.xs,
  },
  searchInput: { flex: 1, fontFamily: fonts.body, fontSize: 15, color: ui.text, paddingVertical: 0 },
  loading: { paddingVertical: spacing.md, alignItems: 'center' },
  retry: { paddingVertical: spacing.sm },
  errorText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.error },
  techRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.border,
  },
  techChosen: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, backgroundColor: ui.brandSoft },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
  avatarSm: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: fonts.displayExtra, fontSize: 11, color: colors.white },
  techName: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 14, color: ui.text },
  techMeta: { fontFamily: fonts.body, fontSize: 12, color: ui.textSecondary, marginTop: 1 },
  link: { fontFamily: fonts.bodySemi, fontSize: 13, color: colors.forest },
  suggestRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  suggest: {
    maxWidth: 220,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ui.surfaceMuted,
    borderWidth: 1,
    borderColor: ui.hairline,
  },
  suggestText: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: ui.textSecondary },
  // Width comes from the wrapper (overview grid); grow only to match the tallest tile in the row.
  stat: {
    flexGrow: 1,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: ui.hairline,
  },
  statValue: { fontFamily: fonts.displayExtra, fontSize: 22, lineHeight: 28, letterSpacing: -0.4, color: ui.text },
  statLabel: { fontFamily: fonts.bodySemi, fontSize: 12.5, color: ui.textSecondary, marginTop: 2 },
  statSub: { fontFamily: fonts.body, fontSize: 11.5, color: ui.textTertiary, marginTop: 3 },
});
