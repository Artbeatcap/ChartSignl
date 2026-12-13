import {
  classifyAuthMethod,
  type AuthIdentity,
  type AuthMethod,
} from './authMethod.js';
import { classifySignupSegment, type SignupSegment } from './exclusions.js';
import type {
  AuthMethodBreakdown,
  ConversionRate,
  Metric,
  SignupConversionMetrics,
  UsageWindow,
  VerificationTimeBreakdown,
} from './types.js';
import {
  classifyVerificationTime,
  emptyAuthMethodCounts,
  emptyVerificationTimeCounts,
} from './verificationTiming.js';

export type { ConversionRate };

export interface SignupMember {
  id: string;
  createdAt: string;
  confirmedAt: string | null;
  email?: string | null;
  role?: string | null;
  premiumOverride?: unknown;
  isAnonymous?: boolean;
  deletedAt?: string | null;
  authMethod?: AuthMethod;
  identities?: AuthIdentity[] | null;
  providers?: string[] | null;
  appProvider?: string | null;
}

export interface TimedUserEvent {
  userId: string;
  createdAt: string;
  /** When both live and archived rows exist for the same entity, keep one. */
  entityId?: string;
}

function fail(error: string): Metric {
  return { ok: false, error };
}

function ok(value: number, prior?: number): Metric {
  return prior === undefined ? { ok: true, value } : { ok: true, value, prior };
}

function parseInstant(iso: string, label: string): number {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) throw new Error(`unreadable ${label} ${iso}`);
  return at;
}

function inWindow(iso: string, start: Date, end: Date): boolean {
  const at = parseInstant(iso, 'timestamp');
  return at >= start.getTime() && at < end.getTime();
}

function rate(numerator: number, denominator: number): ConversionRate {
  return { ok: true, numerator, denominator };
}

function unavailableRate(error: string): ConversionRate {
  return { ok: false, error };
}

/** Deduplicate live + archived rows that share an entity id; keep the earliest. */
export function dedupeTimedEvents(rows: TimedUserEvent[]): TimedUserEvent[] {
  const byEntity = new Map<string, TimedUserEvent>();
  const bare: TimedUserEvent[] = [];
  for (const row of rows) {
    if (!row.entityId) {
      bare.push(row);
      continue;
    }
    const prev = byEntity.get(row.entityId);
    if (!prev) {
      byEntity.set(row.entityId, row);
      continue;
    }
    if (parseInstant(row.createdAt, 'event') < parseInstant(prev.createdAt, 'event')) {
      byEntity.set(row.entityId, row);
    }
  }
  return [...byEntity.values(), ...bare];
}

function firstSaveAfterConfirm(
  member: SignupMember,
  saves: TimedUserEvent[],
  periodEnd: Date
): number | null {
  if (!member.confirmedAt) return null;
  const confirmedAt = parseInstant(member.confirmedAt, 'confirmed_at');
  const end = periodEnd.getTime();
  let first: number | null = null;
  for (const save of saves) {
    if (save.userId !== member.id) continue;
    const at = parseInstant(save.createdAt, 'save');
    if (at < confirmedAt || at >= end) continue;
    if (first === null || at < first) first = at;
  }
  return first;
}

function hasAlertAfterSave(
  memberId: string,
  firstSave: number,
  alerts: TimedUserEvent[],
  periodEnd: Date
): boolean {
  const end = periodEnd.getTime();
  for (const alert of alerts) {
    if (alert.userId !== memberId) continue;
    const at = parseInstant(alert.createdAt, 'alert');
    if (at >= firstSave && at < end) return true;
  }
  return false;
}

export interface PeriodCohort {
  signups: number;
  confirmed: number;
  savedAtlas: number;
  createdAlertAfterSave: number;
  byAuthMethod: AuthMethodBreakdown;
  emailVerificationTiming: VerificationTimeBreakdown;
}

function resolveMethod(member: SignupMember): AuthMethod {
  return (
    member.authMethod ??
    classifyAuthMethod({
      identities: member.identities,
      providers: member.providers,
      appProvider: member.appProvider,
    })
  );
}

export function cohortForPeriod(
  members: SignupMember[],
  saves: TimedUserEvent[],
  alerts: TimedUserEvent[],
  start: Date,
  end: Date,
  exactExclusions: Set<string>,
  segment: SignupSegment = 'eligible'
): PeriodCohort {
  const saveRows = dedupeTimedEvents(saves);
  const alertRows = dedupeTimedEvents(alerts);
  let signups = 0;
  let confirmed = 0;
  let savedAtlas = 0;
  let createdAlertAfterSave = 0;
  const signupBy = emptyAuthMethodCounts();
  const confirmedBy = emptyAuthMethodCounts();
  const timing = emptyVerificationTimeCounts();

  for (const member of members) {
    if (member.deletedAt) continue;
    if (member.isAnonymous) continue;
    if (!inWindow(member.createdAt, start, end)) continue;
    const classified = classifySignupSegment({
      email: member.email,
      role: member.role,
      premiumOverride: member.premiumOverride,
      exactExclusions,
    });
    if (classified !== segment) continue;

    const method = resolveMethod(member);
    signups += 1;
    signupBy[method] += 1;

    const bucket = classifyVerificationTime(member.createdAt, member.confirmedAt, end.getTime());
    // Time buckets are for email/password cohort clarity; OAuth counts as confirmed immediately.
    if (method === 'email') {
      timing[bucket] += 1;
    }

    if (member.confirmedAt && parseInstant(member.confirmedAt, 'confirmed_at') < end.getTime()) {
      confirmed += 1;
      confirmedBy[method] += 1;
      const firstSave = firstSaveAfterConfirm(member, saveRows, end);
      if (firstSave !== null) {
        savedAtlas += 1;
        if (hasAlertAfterSave(member.id, firstSave, alertRows, end)) {
          createdAlertAfterSave += 1;
        }
      }
    }
  }

  return {
    signups,
    confirmed,
    savedAtlas,
    createdAlertAfterSave,
    byAuthMethod: { signups: signupBy, confirmed: confirmedBy },
    emailVerificationTiming: timing,
  };
}

function emptyBreakdown(): AuthMethodBreakdown {
  return {
    signups: emptyAuthMethodCounts(),
    confirmed: emptyAuthMethodCounts(),
  };
}

export function buildSignupConversions(
  members: SignupMember[],
  saves: TimedUserEvent[],
  alerts: TimedUserEvent[],
  window: UsageWindow,
  exactExclusions: Set<string>
): SignupConversionMetrics {
  try {
    const current = cohortForPeriod(
      members,
      saves,
      alerts,
      window.start,
      window.end,
      exactExclusions,
      'eligible'
    );
    const prior = cohortForPeriod(
      members,
      saves,
      alerts,
      window.priorStart,
      window.priorEnd,
      exactExclusions,
      'eligible'
    );
    return {
      signups: ok(current.signups, prior.signups),
      confirmed: ok(current.confirmed, prior.confirmed),
      savedAtlas: ok(current.savedAtlas, prior.savedAtlas),
      createdAlertAfterSave: ok(current.createdAlertAfterSave, prior.createdAlertAfterSave),
      confirmedOfSignups: rate(current.confirmed, current.signups),
      savedOfConfirmed: rate(current.savedAtlas, current.confirmed),
      alertOfSaved: rate(current.createdAlertAfterSave, current.savedAtlas),
      byAuthMethod: current.byAuthMethod,
      emailVerificationTiming: current.emailVerificationTiming,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return {
      signups: fail(error),
      confirmed: fail(error),
      savedAtlas: fail(error),
      createdAlertAfterSave: fail(error),
      confirmedOfSignups: unavailableRate(error),
      savedOfConfirmed: unavailableRate(error),
      alertOfSaved: unavailableRate(error),
      byAuthMethod: emptyBreakdown(),
      emailVerificationTiming: emptyVerificationTimeCounts(),
    };
  }
}

/** Format a rate for text/HTML. Zero denominator is a dash, never 0%. */
export function formatConversionRate(rateValue: ConversionRate): string {
  if (!rateValue.ok) return `unavailable — ${rateValue.error}`;
  if (rateValue.denominator === 0) return '—';
  const pct = Math.round((rateValue.numerator / rateValue.denominator) * 100);
  return `${rateValue.numerator} / ${rateValue.denominator} (${pct}%)`;
}
