import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Camera, ImagePlus, Plus, X } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import {
  BizChoice,
  BizDateField,
  BizField,
  BizPill,
  BizSheet,
  SuggestionChips,
  TechnicianField,
  type TechPick,
} from '@/components/admin/business/BizKit';
import { escapeHtml, printHtml } from '@/components/admin/business/OfficeKit';
import { formatDayKey, istTodayKey } from '@/components/admin/DateRangePicker';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { Button } from '@/components/ui/Button';
import { ListEmptyRetry } from '@/components/ui/ListEmptyRetry';
import { Spinner } from '@/components/ui/Spinner';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { colors, fonts, spacing, ui } from '@/constants/theme';
import { api, getApiErrorMessage, screenLoadConfig } from '@/lib/api';
import { confirmAsync } from '@/lib/confirm';
import { mediaUrl } from '@/lib/images';
import { haptic } from '@/lib/motion';
import { pickImageFromCamera, pickImagesFromLibrary } from '@/lib/pickImages';
import { adminRoutes, appReplace } from '@/lib/routes';
import { uploadImage } from '@/lib/upload';
import type { AuditActivity, AuditEntry, AuditReport, BusinessCard } from '@/types/office';
import { BRAND_LOGO_DATA_URI } from '@/lib/brandLogo';

const ACTIVITY: Record<AuditActivity, { label: string; tone: BadgeTone }> = {
  nil: { label: 'Nil', tone: 'success' },
  low: { label: 'Low', tone: 'sky' },
  medium: { label: 'Medium', tone: 'warning' },
  high: { label: 'High', tone: 'danger' },
};
const ACTIVITY_KEYS = Object.keys(ACTIVITY) as AuditActivity[];
const MAX_PHOTOS = 6;

const SERVICE_IDEAS = ['General Pest Control', 'Cockroach Control', 'Rodent Control', 'Termite Treatment', 'Mosquito Control', 'Fumigation'];
const AREA_IDEAS = ['Kitchen', 'Store room', 'Dining area', 'Washroom', 'Drainage', 'Garbage area', 'Office', 'Warehouse', 'Outside perimeter'];
const PEST_IDEAS = ['Cockroach', 'Rodent', 'Flies', 'Ants', 'Lizard', 'Mosquito', 'Termite', 'Stored product pests', 'None seen'];
const TREATMENT_IDEAS = ['Gel baiting', 'Spray', 'Rodent bait station', 'Glue pad', 'Fogging', 'Dusting'];

type Form = {
  date: string;
  serviceName: string;
  tech: TechPick | null;
  technicianName: string;
  clientName: string;
  clientPhone: string;
  siteName: string;
  siteAddress: string;
  summary: string;
  nextVisit: string;
  entries: AuditEntry[];
};

function emptyForm(): Form {
  return {
    date: istTodayKey(),
    serviceName: '',
    tech: null,
    technicianName: '',
    clientName: '',
    clientPhone: '',
    siteName: '',
    siteAddress: '',
    summary: '',
    nextVisit: '',
    entries: [],
  };
}

function formOf(a: AuditReport): Form {
  return {
    date: a.date,
    serviceName: a.serviceName ?? '',
    tech: a.technicianId ? { id: a.technicianId, name: a.technicianName } : null,
    technicianName: a.technicianName,
    clientName: a.clientName,
    clientPhone: a.clientPhone ?? '',
    siteName: a.siteName,
    siteAddress: a.siteAddress,
    summary: a.summary ?? '',
    nextVisit: a.nextVisit ?? '',
    entries: (a.entries ?? []).map((e) => ({ ...e, photos: [...(e.photos ?? [])] })),
  };
}

function emptyEntry(): AuditEntry {
  return { area: '', pest: '', activity: 'nil', observation: '', treatment: '', recommendation: '', photos: [] };
}

function absoluteUrl(path: string): string {
  const url = mediaUrl(path);
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      return new URL(url, window.location.href).href;
    } catch {
      return url;
    }
  }
  return url;
}

/** Printable report (browser → Print → Save as PDF). */
function reportHtml(a: AuditReport, business: BusinessCard | null): string {
  const e = escapeHtml;
  const entries = a.entries ?? [];
  const rows = entries
    .map(
      (x, i) => `<tr>
<td>${i + 1}</td><td><b>${e(x.area)}</b>${x.pest ? `<div class="muted">${e(x.pest)}</div>` : ''}</td>
<td><span class="lvl ${x.activity}">${ACTIVITY[x.activity].label}</span></td>
<td>${e(x.observation) || '—'}</td><td>${e(x.treatment) || '—'}</td><td>${e(x.recommendation) || '—'}</td></tr>${
        x.photos.length
          ? `<tr><td></td><td colspan="5" class="photos">${x.photos.map((p) => `<img src="${e(absoluteUrl(p))}" alt="">`).join('')}</td></tr>`
          : ''
      }`,
    )
    .join('');
  const s = a.stats;
  return `
<div class="head">
  <div><img class="logo" src="${BRAND_LOGO_DATA_URI}" alt="${e(business?.name ?? 'Mr Antidot')}">
    ${business?.legalName ? `<div><b>${e(business.legalName)}</b></div>` : ''}
    ${business?.address ? `<div class="muted">${e(business.address)}</div>` : ''}
    <div class="muted">${[business?.phone, business?.email].filter(Boolean).map((x) => e(x)).join(' · ')}</div>
    ${business?.gstin ? `<div class="muted">GSTIN ${e(business.gstin)}</div>` : ''}
  </div>
  <div style="text-align:right"><h1>Pest Audit Report</h1><div><b>${e(a.code)}</b></div>
    <div class="muted">Visit: ${e(formatDayKey(a.date, true))}</div>
    <div class="muted">${a.status === 'submitted' ? 'Submitted' : 'Draft'}</div></div>
</div>
<div class="grid">
  <div><b>Client</b> ${e(a.clientName)}</div><div><b>Phone</b> ${e(a.clientPhone) || '—'}</div>
  <div><b>Site</b> ${e(a.siteName)}</div><div><b>Service</b> ${e(a.serviceName) || '—'}</div>
  <div style="grid-column:1/3"><b>Site address</b> ${e(a.siteAddress)}</div>
  <div><b>Technician</b> ${e(a.technicianName)}</div>${a.nextVisit ? `<div><b>Next visit</b> ${e(formatDayKey(a.nextVisit, true))}</div>` : '<div></div>'}
</div>
<h2>Findings — ${s.areas} ${s.areas === 1 ? 'area' : 'areas'} checked${s.high ? ` · ${s.high} high` : ''}${s.medium ? ` · ${s.medium} medium` : ''}${s.low ? ` · ${s.low} low` : ''}</h2>
<table><thead><tr><th>#</th><th>Area / pest</th><th>Activity</th><th>Observation</th><th>Treatment done</th><th>Recommendation</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6">No areas recorded.</td></tr>'}</tbody></table>
${a.summary ? `<h2>Summary</h2><div>${e(a.summary).replace(/\n/g, '<br>')}</div>` : ''}
<div class="sign"><div>Technician: ${e(a.technicianName)}</div><div>Client signature</div></div>`;
}

function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Text style={styles.panelTitle}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export default function AdminAuditEditScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const [auditId, setAuditId] = useState<string | undefined>(typeof params.id === 'string' && params.id ? params.id : undefined);
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [business, setBusiness] = useState<BusinessCard | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [loading, setLoading] = useState(Boolean(auditId));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [entryIndex, setEntryIndex] = useState<number | null>(null);
  const [entry, setEntry] = useState<AuditEntry>(emptyEntry);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    if (!auditId) return;
    setLoading(true);
    try {
      const { data } = await api.get<{ audit: AuditReport; business: BusinessCard }>(`/admin/office/audits/${auditId}`, {
        ...screenLoadConfig,
        skipCache: true,
      });
      setAudit(data.audit);
      setBusiness(data.business);
      setForm(formOf(data.audit));
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load the audit report'));
    } finally {
      setLoading(false);
    }
  }, [auditId]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const techName = (form.tech?.name ?? form.technicianName).trim();
  const phoneDigits = form.clientPhone.replace(/\D/g, '');
  const phoneOk = !form.clientPhone.trim() || (phoneDigits.length >= 10 && phoneDigits.length <= 13);
  const missing = [
    !techName && 'technician name',
    !form.clientName.trim() && 'client name',
    !form.siteName.trim() && 'site name',
    !form.siteAddress.trim() && 'site address',
  ].filter(Boolean) as string[];
  const canSave = missing.length === 0 && phoneOk && Boolean(form.date);
  const canSubmit = canSave && form.entries.length > 0;

  const payload = (status?: 'draft' | 'submitted') => ({
    date: form.date,
    serviceName: form.serviceName.trim(),
    technicianId: form.tech?.id ?? null,
    technicianName: techName,
    clientName: form.clientName.trim(),
    clientPhone: form.clientPhone.trim(),
    siteName: form.siteName.trim(),
    siteAddress: form.siteAddress.trim(),
    summary: form.summary.trim(),
    nextVisit: form.nextVisit || '',
    entries: form.entries.map((e) => ({
      area: e.area.trim(),
      pest: e.pest?.trim() ?? '',
      activity: e.activity,
      observation: e.observation?.trim() ?? '',
      treatment: e.treatment?.trim() ?? '',
      recommendation: e.recommendation?.trim() ?? '',
      photos: e.photos,
    })),
    ...(status ? { status } : {}),
  });

  async function save(status: 'draft' | 'submitted') {
    if (busy || (status === 'submitted' ? !canSubmit : !canSave)) return;
    setBusy(true);
    try {
      const { data } = auditId
        ? await api.patch<{ audit: AuditReport }>(`/admin/office/audits/${auditId}`, payload(status), { skipErrorToast: true })
        : await api.post<{ audit: AuditReport }>('/admin/office/audits', payload(status), { skipErrorToast: true });
      haptic('success');
      Toast.show({
        type: 'success',
        text1: status === 'submitted' ? `${data.audit.code} submitted` : `${data.audit.code} saved as draft`,
        text2: status === 'submitted' ? 'Print or save it as a PDF for the client' : undefined,
      });
      setAudit(data.audit);
      setForm(formOf(data.audit));
      if (!auditId) {
        setAuditId(data.audit.id);
        router.setParams({ id: data.audit.id });
        // Letterhead for printing.
        api
          .get<{ business: BusinessCard }>(`/admin/office/audits/${data.audit.id}`, { skipErrorToast: true })
          .then(({ data: d }) => setBusiness(d.business))
          .catch(() => undefined);
      }
    } catch (err) {
      haptic('error');
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not save the report') });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!auditId || !audit) return;
    const yes = await confirmAsync({
      title: `Delete ${audit.code}?`,
      message: `The audit report for ${audit.clientName} (${audit.siteName}) is removed for good.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!yes) return;
    setBusy(true);
    try {
      await api.delete(`/admin/office/audits/${auditId}`, { skipErrorToast: true });
      Toast.show({ type: 'success', text1: `${audit.code} deleted` });
      if (router.canGoBack()) router.back();
      else appReplace(adminRoutes.audits);
    } catch (err) {
      Toast.show({ type: 'error', text1: getApiErrorMessage(err, 'Could not delete the report') });
      setBusy(false);
    }
  }

  function print() {
    if (!audit) return;
    // Print what is on screen (saved or not), numbered as the saved report.
    const draft: AuditReport = {
      ...audit,
      ...payload(),
      technicianName: techName,
      entries: form.entries,
      stats: {
        areas: form.entries.length,
        high: form.entries.filter((e) => e.activity === 'high').length,
        medium: form.entries.filter((e) => e.activity === 'medium').length,
        low: form.entries.filter((e) => e.activity === 'low').length,
        nil: form.entries.filter((e) => e.activity === 'nil').length,
        photos: form.entries.reduce((s, e) => s + e.photos.length, 0),
      },
    } as AuditReport;
    printHtml(`${audit.code} ${audit.clientName}`, reportHtml(draft, business));
  }

  /* Entries */
  const openEntry = (index: number | null) => {
    setEntryIndex(index === null ? -1 : index);
    setEntry(index === null ? emptyEntry() : { ...form.entries[index]!, photos: [...form.entries[index]!.photos] });
  };
  const setE = <K extends keyof AuditEntry>(key: K, value: AuditEntry[K]) => setEntry((e) => ({ ...e, [key]: value }));
  const entryOk = entry.area.trim().length >= 2;

  function saveEntry() {
    if (!entryOk || entryIndex === null) return;
    const clean: AuditEntry = { ...entry, area: entry.area.trim() };
    setForm((f) => {
      const entries = [...f.entries];
      if (entryIndex < 0) entries.push(clean);
      else entries[entryIndex] = clean;
      return { ...f, entries };
    });
    setEntryIndex(null);
  }

  async function removeEntry(index: number) {
    const e = form.entries[index];
    if (!e) return;
    const yes = await confirmAsync({ title: `Remove “${e.area}”?`, message: 'This area and its photos come off the report.', confirmLabel: 'Remove', destructive: true });
    if (yes) setForm((f) => ({ ...f, entries: f.entries.filter((_, i) => i !== index) }));
  }

  async function addPhotos(source: 'library' | 'camera') {
    const room = MAX_PHOTOS - entry.photos.length;
    if (room <= 0) return;
    const picked = source === 'camera' ? [await pickImageFromCamera()].filter(Boolean) : await pickImagesFromLibrary(room);
    if (!picked.length) return;
    setUploading(true);
    try {
      const urls: string[] = [];
      for (const p of picked.slice(0, room)) {
        if (p) urls.push(await uploadImage(p.uri, undefined, p.mimeType));
      }
      setEntry((e) => ({ ...e, photos: [...e.photos, ...urls].slice(0, MAX_PHOTOS) }));
    } catch (err) {
      Toast.show({ type: 'error', text1: err instanceof Error ? err.message : 'Photo upload failed' });
    } finally {
      setUploading(false);
    }
  }

  const stats = useMemo(() => {
    const n = (l: AuditActivity) => form.entries.filter((e) => e.activity === l).length;
    return { high: n('high'), medium: n('medium'), low: n('low') };
  }, [form.entries]);

  const title = audit ? audit.code : 'New audit report';
  const subtitle = audit
    ? `${audit.clientName} · ${audit.status === 'submitted' ? 'submitted' : 'draft'}`
    : 'Site inspection: areas checked, pests found, treatment and photos';

  if (loading || (auditId && !audit && !error)) {
    return (
      <AdminListShell title={title} subtitle={subtitle} backFallback={adminRoutes.audits}>
        <View style={styles.loading}>
          <Spinner />
        </View>
      </AdminListShell>
    );
  }
  if (error) {
    return (
      <AdminListShell title={title} subtitle={subtitle} backFallback={adminRoutes.audits}>
        <ListEmptyRetry message={error} onRetry={() => void load()} />
      </AdminListShell>
    );
  }

  return (
    <AdminListShell
      title={title}
      subtitle={subtitle}
      backFallback={adminRoutes.audits}
      rightAction={audit ? <BizPill label="Print / PDF" onPress={print} /> : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.inner}>
          <Panel title="Basic information" right={audit ? <StatusBadge label={audit.status === 'submitted' ? 'Submitted' : 'Draft'} tone={audit.status === 'submitted' ? 'success' : 'warning'} /> : undefined}>
            <BizDateField label="Visit date" value={form.date} onChange={(k) => set('date', k || istTodayKey())} past={365} future={1} />
            <BizField label="Service name (optional)" value={form.serviceName} onChangeText={(t) => set('serviceName', t)} placeholder="Enter service name" maxLength={80} autoCapitalize="words" />
            {!form.serviceName ? <SuggestionChips items={SERVICE_IDEAS} onPick={(v) => set('serviceName', v)} /> : null}
            <TechnicianField value={form.tech} onChange={(t) => setForm((f) => ({ ...f, tech: t, technicianName: t?.name ?? f.technicianName }))} />
            {!form.tech ? (
              <BizField
                label="…or type the technician name"
                value={form.technicianName}
                onChangeText={(t) => set('technicianName', t)}
                placeholder="Enter technician name"
                maxLength={80}
                autoCapitalize="words"
              />
            ) : null}
            <BizField label="Client name *" value={form.clientName} onChangeText={(t) => set('clientName', t)} placeholder="Enter client name" maxLength={100} autoCapitalize="words" />
            <BizField
              label="Client phone (optional)"
              value={form.clientPhone}
              onChangeText={(t) => set('clientPhone', t.replace(/[^\d+\s-]/g, ''))}
              placeholder="10-digit mobile"
              keyboardType="phone-pad"
              maxLength={16}
              hint={phoneOk ? undefined : 'Enter a valid mobile number'}
            />
            <BizField label="Site name *" value={form.siteName} onChangeText={(t) => set('siteName', t)} placeholder="Enter site name (e.g. Jade Foods – Central kitchen)" maxLength={100} autoCapitalize="words" />
            <BizField label="Site address *" value={form.siteAddress} onChangeText={(t) => set('siteAddress', t)} placeholder="Enter site address" multiline maxLength={400} />
          </Panel>

          <Panel
            title="Audit report entries"
            right={
              <Text style={styles.countPill}>
                {form.entries.length} {form.entries.length === 1 ? 'entry' : 'entries'}
                {stats.high ? ` · ${stats.high} high` : ''}
              </Text>
            }
          >
            {form.entries.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>No audit reports added yet</Text>
                <Text style={styles.emptySub}>Tap Add audit entry below — one for each area you checked.</Text>
              </View>
            ) : (
              form.entries.map((e, i) => (
                <View key={`${e.id ?? 'n'}-${i}`} style={styles.entry}>
                  <View style={styles.entryHead}>
                    <Text style={styles.entryTitle} numberOfLines={1}>
                      {i + 1}. {e.area}
                      {e.pest ? ` · ${e.pest}` : ''}
                    </Text>
                    <StatusBadge label={`Activity: ${ACTIVITY[e.activity].label}`} tone={ACTIVITY[e.activity].tone} />
                  </View>
                  {e.observation ? <Text style={styles.entryLine}>Seen: {e.observation}</Text> : null}
                  {e.treatment ? <Text style={styles.entryLine}>Done: {e.treatment}</Text> : null}
                  {e.recommendation ? <Text style={styles.entryLine}>Advice: {e.recommendation}</Text> : null}
                  {e.photos.length ? (
                    <View style={styles.thumbs}>
                      {e.photos.map((p) => (
                        <Image key={p} source={{ uri: mediaUrl(p) }} style={styles.thumbSmall} />
                      ))}
                    </View>
                  ) : null}
                  <View style={styles.entryActions}>
                    <BizPill label="Edit" onPress={() => openEntry(i)} />
                    <BizPill label="Remove" onPress={() => void removeEntry(i)} />
                  </View>
                </View>
              ))
            )}
            <Pressable onPress={() => openEntry(null)} style={({ pressed }) => [styles.addEntry, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Add audit entry">
              <Plus size={18} color={colors.amberInk} strokeWidth={2.4} />
              <Text style={styles.addEntryText}>Add audit entry</Text>
            </Pressable>
          </Panel>

          <Panel title="Summary for the client">
            <BizField
              label="Overall finding / note (optional)"
              value={form.summary}
              onChangeText={(t) => set('summary', t)}
              placeholder="e.g. Moderate cockroach activity in kitchen drains, treated with gel. Keep drains covered at night."
              multiline
              maxLength={1000}
            />
            <BizDateField label="Next visit (optional)" value={form.nextVisit} onChange={(k) => set('nextVisit', k)} past={0} future={180} optional />
          </Panel>

          {missing.length ? <Text style={styles.missing}>Fill in: {missing.join(', ')}</Text> : null}
          {canSave && !form.entries.length ? <Text style={styles.missing}>Add at least one entry to submit the report.</Text> : null}

          <View style={styles.actions}>
            {audit ? <Button title="Delete" variant="dangerOutline" size="md" fullWidth={false} disabled={busy} onPress={() => void remove()} /> : null}
            <View style={styles.flex} />
            {audit ? (
              <Button title="Print / PDF" variant="outline" size="md" fullWidth={false} disabled={busy} onPress={print} />
            ) : null}
            <Button title="Save draft" variant="outline" size="md" fullWidth={false} disabled={!canSave || busy} onPress={() => void save('draft')} />
            <Button
              title={audit?.status === 'submitted' ? 'Save report' : 'Submit audit report'}
              variant="premium"
              size="md"
              fullWidth={false}
              loading={busy}
              disabled={!canSubmit || busy}
              onPress={() => void save('submitted')}
            />
          </View>
        </View>
      </ScrollView>

      <BizSheet
        visible={entryIndex !== null}
        title={entryIndex !== null && entryIndex >= 0 ? 'Edit entry' : 'Add audit entry'}
        subtitle="One area of the site: what was found, what was done, what the client should do"
        onClose={() => setEntryIndex(null)}
        busy={uploading}
        canSave={entryOk && !uploading}
        saveLabel={entryIndex !== null && entryIndex >= 0 ? 'Update entry' : 'Add entry'}
        onSave={saveEntry}
      >
        <BizField label="Area *" value={entry.area} onChangeText={(t) => setE('area', t)} placeholder="e.g. Kitchen" maxLength={80} autoCapitalize="words" />
        {!entry.area ? <SuggestionChips items={AREA_IDEAS} onPick={(v) => setE('area', v)} /> : null}
        <BizField label="Pest found" value={entry.pest ?? ''} onChangeText={(t) => setE('pest', t)} placeholder="e.g. Cockroach" maxLength={80} autoCapitalize="words" />
        {!entry.pest ? <SuggestionChips items={PEST_IDEAS} onPick={(v) => setE('pest', v)} /> : null}
        <BizChoice
          label="Activity level"
          options={ACTIVITY_KEYS.map((k) => ({ key: k, label: ACTIVITY[k].label }))}
          value={entry.activity}
          onChange={(k) => setE('activity', k as AuditActivity)}
        />
        <BizField label="Observation" value={entry.observation ?? ''} onChangeText={(t) => setE('observation', t)} placeholder="What you saw: droppings, live sightings, gaps, moisture…" multiline maxLength={500} />
        <BizField label="Treatment / chemical used" value={entry.treatment ?? ''} onChangeText={(t) => setE('treatment', t)} placeholder="e.g. Gel baiting in cabinets, 2 bait stations" multiline maxLength={300} />
        {!entry.treatment ? <SuggestionChips items={TREATMENT_IDEAS} onPick={(v) => setE('treatment', v)} /> : null}
        <BizField label="Suggestion for the client" value={entry.recommendation ?? ''} onChangeText={(t) => setE('recommendation', t)} placeholder="e.g. Cover drains at night, clear garbage daily" multiline maxLength={500} />
        <Text style={styles.label}>
          Photos ({entry.photos.length}/{MAX_PHOTOS})
        </Text>
        <View style={styles.thumbs}>
          {entry.photos.map((p) => (
            <View key={p} style={styles.thumbWrap}>
              <Image source={{ uri: mediaUrl(p) }} style={styles.thumb} />
              <Pressable
                onPress={() => setEntry((e) => ({ ...e, photos: e.photos.filter((x) => x !== p) }))}
                style={styles.thumbX}
                accessibilityRole="button"
                accessibilityLabel="Remove photo"
                hitSlop={6}
              >
                <X size={12} color={colors.white} strokeWidth={3} />
              </Pressable>
            </View>
          ))}
          {entry.photos.length < MAX_PHOTOS ? (
            <>
              <Pressable onPress={() => void addPhotos('library')} disabled={uploading} style={({ pressed }) => [styles.addPhoto, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Upload photos">
                {uploading ? <Spinner /> : <ImagePlus size={20} color={colors.amberInk} />}
                <Text style={styles.addPhotoText}>{uploading ? 'Uploading…' : Platform.OS === 'web' ? 'Upload' : 'Gallery'}</Text>
              </Pressable>
              {Platform.OS !== 'web' ? (
                <Pressable onPress={() => void addPhotos('camera')} disabled={uploading} style={({ pressed }) => [styles.addPhoto, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Take a photo">
                  <Camera size={20} color={colors.amberInk} />
                  <Text style={styles.addPhotoText}>Camera</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
        </View>
      </BizSheet>
    </AdminListShell>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl * 2 },
  inner: { width: '100%', maxWidth: 920, alignSelf: 'center' },
  panel: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ui.hairline,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: spacing.sm },
  panelTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: ui.text },
  label: { fontFamily: fonts.bodySemi, fontSize: 13, color: ui.text, marginBottom: 6 },
  countPill: {
    fontFamily: fonts.bodySemi,
    fontSize: 12.5,
    color: colors.amberInk,
    backgroundColor: '#FFF6DD',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  emptyBox: { borderWidth: 1, borderStyle: 'dashed', borderColor: ui.border, borderRadius: 16, padding: spacing.lg, alignItems: 'center', backgroundColor: '#F8FAF9' },
  emptyTitle: { fontFamily: fonts.bodySemi, fontSize: 14.5, color: ui.text },
  emptySub: { fontFamily: fonts.body, fontSize: 12.5, color: ui.textSecondary, marginTop: 4, textAlign: 'center' },
  entry: { borderWidth: 1, borderColor: ui.hairline, borderRadius: 14, padding: 12, marginBottom: 10, backgroundColor: '#FCFDFC' },
  entryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  entryTitle: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 14.5, color: ui.text },
  entryLine: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: ui.textSecondary, marginTop: 4 },
  entryActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  addEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: '#F0C75E',
    backgroundColor: '#FFFBEE',
    borderRadius: 14,
    paddingVertical: 13,
    marginTop: spacing.sm,
  },
  addEntryText: { fontFamily: fonts.bodySemi, fontSize: 14.5, color: colors.amberInk },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, marginBottom: 4 },
  thumbSmall: { width: 64, height: 48, borderRadius: 8, backgroundColor: ui.border },
  thumbWrap: { position: 'relative' },
  thumb: { width: 84, height: 64, borderRadius: 10, backgroundColor: ui.border },
  thumbX: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.error,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhoto: {
    width: 84,
    height: 64,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#F0C75E',
    backgroundColor: '#FFFBEE',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  addPhotoText: { fontFamily: fonts.bodyMedium, fontSize: 11.5, color: colors.amberInk },
  missing: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.amberInk, marginTop: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: spacing.md },
});
