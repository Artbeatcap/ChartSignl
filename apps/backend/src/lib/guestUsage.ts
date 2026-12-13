import { createHash, randomUUID } from 'crypto';
import { supabaseAdmin } from './supabase.js';

export const GUEST_COOKIE_NAME = 'cs_guest';
export const GUEST_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const GUEST_LIMIT_MESSAGE =
  "You've used your free analysis. Create an account for 3 Atlas runs per week.";

export type GuestMatchKind = 'none' | 'cookie' | 'ip' | 'both';
export type GuestQuotaEventType = 'success' | 'quota_match' | 'blocked_analyze' | 'locked_cta';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function guestKeyFromCookie(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!UUID_RE.test(value)) return null;
  return value.toLowerCase();
}

export function newGuestKey(): string {
  return randomUUID();
}

export function hashGuestIp(ip: string): string | null {
  const trimmed = ip.trim();
  if (!trimmed || trimmed === 'unknown') return null;
  const secret =
    process.env.GUEST_RATE_LIMIT_SECRET ||
    process.env.NEWSLETTER_API_SECRET ||
    'dev-guest-rate-limit';
  return createHash('sha256').update(`${secret}:${trimmed}`).digest('hex');
}

export function isGuestUsedThisWeek(
  rows: Array<{ last_used_at: string }>,
  now = Date.now()
): boolean {
  return rows.some((row) => {
    const at = Date.parse(row.last_used_at);
    return Number.isFinite(at) && now - at < GUEST_WEEK_MS;
  });
}

export function classifyGuestMatchKind(input: {
  cookieHits: number;
  ipHits: number;
}): GuestMatchKind {
  const cookie = input.cookieHits > 0;
  const ip = input.ipHits > 0;
  if (cookie && ip) return 'both';
  if (cookie) return 'cookie';
  if (ip) return 'ip';
  return 'none';
}

type GuestUsageRow = {
  guest_key: string;
  ip_hash: string | null;
  last_used_at: string;
};

/**
 * One DB round-trip for remaining + match classification.
 * GET status, locked CTA, and blocked analyze all use this.
 */
export async function inspectGuestQuota(input: {
  guestKey: string;
  ipHash: string | null;
}): Promise<{ remaining: 0 | 1; matchKind: GuestMatchKind }> {
  const since = new Date(Date.now() - GUEST_WEEK_MS).toISOString();
  const filters = [`guest_key.eq.${input.guestKey}`];
  if (input.ipHash) filters.push(`ip_hash.eq.${input.ipHash}`);

  const { data, error } = await supabaseAdmin
    .from('guest_usage')
    .select('guest_key, ip_hash, last_used_at')
    .or(filters.join(','))
    .gte('last_used_at', since)
    .limit(20);

  if (error) {
    console.error('[Guest] inspect failed:', error);
    throw error;
  }

  const rows = (data ?? []) as GuestUsageRow[];
  const cookieHits = rows.filter((row) => row.guest_key === input.guestKey).length;
  const ipHits = input.ipHash
    ? rows.filter((row) => row.ip_hash === input.ipHash).length
    : 0;

  return {
    remaining: isGuestUsedThisWeek(rows) ? 0 : 1,
    matchKind: classifyGuestMatchKind({ cookieHits, ipHits }),
  };
}

export async function guestRemaining(input: {
  guestKey: string;
  ipHash: string | null;
}): Promise<0 | 1> {
  const { remaining } = await inspectGuestQuota(input);
  return remaining;
}

/** Best-effort aggregate event — never stores IP, cookie, email, or token. */
export async function recordGuestQuotaEvent(
  eventType: GuestQuotaEventType,
  matchKind: GuestMatchKind | null = null
): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from('guest_quota_events').insert({
      event_type: eventType,
      match_kind: matchKind,
    });
    if (error) {
      // Table may not exist until migration is applied — do not fail guest analyze.
      console.error('[Guest] quota event insert failed:', error.message);
    }
  } catch (err) {
    console.error('[Guest] quota event insert error:', err);
  }
}

export async function consumeGuestQuota(input: {
  guestKey: string;
  ipHash: string;
}): Promise<void> {
  const { error } = await supabaseAdmin.from('guest_usage').insert({
    guest_key: input.guestKey,
    ip_hash: input.ipHash,
    last_used_at: new Date().toISOString(),
    used_count: 1,
  });
  if (error) {
    console.error('[Guest] consume failed:', error);
    throw error;
  }
}
