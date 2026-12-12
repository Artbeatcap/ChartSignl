/**
 * Segment rules for weekly usage and signup conversion counts.
 * Aggregate-only: never log or render emails from these helpers.
 */

export type SignupSegment = 'eligible' | 'controlled test' | 'other excluded';

const CONTROLLED_TEST_ALIAS = /\+chartsignltest@/i;
const OTHER_EXCLUDED_EMAIL =
  /(@(chartsignl\.com|example\.(com|org|net)|[^@]+\.(test|invalid))$|^(test|qa|automation)([+._-][^@]*|[0-9]+)?@)/i;
const INTERNAL_ROLES = new Set(['admin', 'owner', 'staff', 'test', 'internal']);

/** Exact identities excluded from customer counts. Comma or whitespace separated. */
export function configuredExactExclusions(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const raw = env.USAGE_REPORT_EXCLUDE_EMAILS?.trim() ?? '';
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[,;\s]+/)
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean)
  );
}

function truthyFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === 't' || normalized === '1';
  }
  return false;
}

export interface SegmentInput {
  email?: string | null;
  role?: string | null;
  premiumOverride?: unknown;
  /** Exact controlled identities from USAGE_REPORT_EXCLUDE_EMAILS. */
  exactExclusions?: Set<string>;
}

/**
 * Classify one account. The dedicated +chartsignltest alias is always a
 * controlled test. Other plus-addresses stay eligible unless listed exactly
 * in USAGE_REPORT_EXCLUDE_EMAILS or matched by the internal/test patterns.
 */
export function classifySignupSegment(input: SegmentInput): SignupSegment {
  const email = (input.email ?? '').trim();
  const lower = email.toLowerCase();
  if (CONTROLLED_TEST_ALIAS.test(email)) return 'controlled test';
  if (input.exactExclusions?.has(lower)) return 'controlled test';

  const role = String(input.role ?? '')
    .trim()
    .toLowerCase();
  if (INTERNAL_ROLES.has(role) || truthyFlag(input.premiumOverride) || OTHER_EXCLUDED_EMAIL.test(email)) {
    return 'other excluded';
  }
  return 'eligible';
}

export function isCustomerSignup(input: SegmentInput): boolean {
  return classifySignupSegment(input) === 'eligible';
}
