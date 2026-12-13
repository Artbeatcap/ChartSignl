/**
 * Email verification latency buckets for weekly conversion reporting.
 */

export type VerificationTimeBucket =
  | 'under_5m'
  | 'from_5m_to_20m'
  | 'from_20m_to_24h'
  | 'over_24h'
  | 'unconfirmed';

export interface AuthMethodCounts {
  email: number;
  google: number;
  apple: number;
  other: number;
}

export interface VerificationTimeCounts {
  under_5m: number;
  from_5m_to_20m: number;
  from_20m_to_24h: number;
  over_24h: number;
  unconfirmed: number;
}

const FIVE_MIN = 5 * 60_000;
const TWENTY_MIN = 20 * 60_000;
const DAY = 24 * 60 * 60_000;

export function emptyAuthMethodCounts(): AuthMethodCounts {
  return { email: 0, google: 0, apple: 0, other: 0 };
}

export function emptyVerificationTimeCounts(): VerificationTimeCounts {
  return {
    under_5m: 0,
    from_5m_to_20m: 0,
    from_20m_to_24h: 0,
    over_24h: 0,
    unconfirmed: 0,
  };
}

/** Bucket confirmation latency. Unconfirmed when confirmedAt is missing or after periodEnd. */
export function classifyVerificationTime(
  createdAt: string,
  confirmedAt: string | null | undefined,
  periodEndMs: number
): VerificationTimeBucket {
  if (!confirmedAt) return 'unconfirmed';
  const created = Date.parse(createdAt);
  const confirmed = Date.parse(confirmedAt);
  if (!Number.isFinite(created) || !Number.isFinite(confirmed)) return 'unconfirmed';
  if (confirmed >= periodEndMs) return 'unconfirmed';
  const delta = confirmed - created;
  if (delta < 0) return 'unconfirmed';
  if (delta < FIVE_MIN) return 'under_5m';
  if (delta < TWENTY_MIN) return 'from_5m_to_20m';
  if (delta <= DAY) return 'from_20m_to_24h';
  return 'over_24h';
}
