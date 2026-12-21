import type { IUser } from '../models/User';

export type TechPayMode = 'percent' | 'flat';

export type TechPayConfig = {
  payMode?: TechPayMode | null;
  payPercent?: number | null;
  payFlat?: number | null;
};

/**
 * Job value a technician's % pay is worked out on: the bill before GST (item total after coupon,
 * discounts and extra charges). GST is tax owed to the government, so it is never part of their pay —
 * and switching a bill between GST and Non-GST leaves their pay unchanged.
 */
export function payBase(amount?: { total?: number | null; gst?: number | null } | null): number {
  const total = Math.max(0, Number(amount?.total) || 0);
  const gst = Math.max(0, Number(amount?.gst) || 0);
  return Math.max(0, Math.round((total - gst) * 100) / 100);
}

/** Admin-configured take-home for a completed job; `jobTotal` is the value before GST (see payBase). */
export function computeTechEarning(jobTotal: number, tech?: TechPayConfig | null): number {
  const total = Math.max(0, Number(jobTotal) || 0);
  if (!tech) return Math.round(total);
  if (tech.payMode === 'flat') {
    return Math.max(0, Math.round(Number(tech.payFlat) || 0));
  }
  const pct = Math.min(100, Math.max(0, Number(tech.payPercent ?? 100)));
  return Math.max(0, Math.round((total * pct) / 100));
}

/** Prefer locked-in booking.technicianEarning; else compute from config / job total. */
export function resolveTechEarning(
  booking: { technicianEarning?: number | null; amount?: { total?: number; gst?: number } | null },
  tech?: TechPayConfig | null,
): number {
  if (typeof booking.technicianEarning === 'number' && Number.isFinite(booking.technicianEarning)) {
    return Math.max(0, Math.round(booking.technicianEarning));
  }
  return computeTechEarning(payBase(booking.amount), tech);
}

export function formatPaySummary(tech: TechPayConfig): string {
  if (tech.payMode === 'flat') {
    return `Flat ₹${Math.round(Number(tech.payFlat) || 0)} / job`;
  }
  return `${Math.round(Number(tech.payPercent ?? 100))}% of job value (before GST)`;
}

export function payConfigFromUser(user: IUser | TechPayConfig | null | undefined): TechPayConfig {
  if (!user) return { payMode: 'percent', payPercent: 100, payFlat: 0 };
  return {
    payMode: user.payMode === 'flat' ? 'flat' : 'percent',
    payPercent: user.payPercent ?? 100,
    payFlat: user.payFlat ?? 0,
  };
}
