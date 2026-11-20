import { parseGeneratedAt } from '../briefShared/parseGeneratedAt.js';
import type { StoredDailyBrief } from './types.js';

/** Morning briefs should not send if older than ~36 hours. */
const MAX_AGE_MS = 36 * 60 * 60 * 1000;
/** The artifact must have been stored after the morning build window opens. */
const MORNING_READY_MINUTES_ET = 7 * 60;

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

export type FreshnessResult =
  | { ok: true }
  | { ok: false; reason: string };

/** YYYY-MM-DD for an instant, in US Eastern — the session clock both sides use. */
export function easternDay(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

export function labelDay(dateLabel: string): string | null {
  const iso = dateLabel.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const named = dateLabel.match(/([A-Za-z]+)\s+(\d{1,2}),\s*(20\d{2})/);
  if (!named) return null;
  const month = MONTHS.indexOf(named[1].toLowerCase());
  if (month < 0) return null;
  return `${named[3]}-${String(month + 1).padStart(2, '0')}-${String(Number(named[2])).padStart(2, '0')}`;
}

export function easternClock(ms: number): { day: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export function checkArtifactFreshness(stored: StoredDailyBrief | null, now = Date.now()): FreshnessResult {
  if (!stored) {
    return { ok: false, reason: 'No daily brief artifact found' };
  }

  if (stored.data_stale) {
    return { ok: false, reason: 'Latest artifact is marked data_stale=true' };
  }

  if (!stored.generated_at) {
    return { ok: false, reason: 'Latest artifact has no generated_at timestamp' };
  }

  const generatedAt = parseGeneratedAt(stored.generated_at);
  if (Number.isNaN(generatedAt)) {
    return { ok: false, reason: `Invalid generated_at: ${stored.generated_at}` };
  }

  const ageMs = now - generatedAt;
  if (ageMs > MAX_AGE_MS) {
    const hours = Math.floor(ageMs / (60 * 60 * 1000));
    return { ok: false, reason: `Artifact is ${hours} hours old (max 36 hours)` };
  }

  const today = easternDay(now);
  const labeled = labelDay(stored.date_label);
  if (labeled !== today) {
    return {
      ok: false,
      reason: `Artifact is labelled ${labeled ?? stored.date_label}, not today (${today}) — upstream brief did not publish`,
    };
  }

  const received = Date.parse(stored.received_at);
  if (Number.isNaN(received)) {
    return { ok: false, reason: 'Latest artifact has no received_at timestamp' };
  }
  const receivedClock = easternClock(received);
  if (receivedClock.day !== today || receivedClock.minutes < MORNING_READY_MINUTES_ET) {
    return {
      ok: false,
      reason: `Artifact was received ${receivedClock.day} before 07:00 ET, not after the morning build`,
    };
  }

  return { ok: true };
}
