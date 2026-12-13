import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildSignupConversions,
  type SignupMember,
  type TimedUserEvent,
} from './conversions.js';
import { configuredExactExclusions, isCustomerSignup } from './exclusions.js';
import {
  emptyAuthMethodCounts,
  emptyVerificationTimeCounts,
} from './verificationTiming.js';
import {
  POSTHOG_NOT_CONNECTED,
  type ActivityMetrics,
  type GuestQuotaMetrics,
  type AppAndWebsite,
  type AuthMethodBreakdown,
  type Metric,
  type SignupConversionMetrics,
  type UsageReportData,
  type UsageWindow,
  type UserMetrics,
} from './types.js';

const PAGE = 1000;
const MAX_ROWS = 50_000;

type AuthIdentityRow = {
  provider: string;
  createdAt: string | null;
};

type AuthUser = {
  id: string;
  created_at: string;
  email: string | null;
  email_confirmed_at: string | null;
  is_anonymous: boolean;
  deleted_at: string | null;
  providers: string[];
  identities: AuthIdentityRow[];
  appProvider: string | null;
};

function emptyAuthBreakdown(): AuthMethodBreakdown {
  return {
    signups: emptyAuthMethodCounts(),
    confirmed: emptyAuthMethodCounts(),
  };
}

function unavailableConversions(error: string): SignupConversionMetrics {
  return {
    signups: fail(error),
    confirmed: fail(error),
    savedAtlas: fail(error),
    createdAlertAfterSave: fail(error),
    confirmedOfSignups: { ok: false, error },
    savedOfConfirmed: { ok: false, error },
    alertOfSaved: { ok: false, error },
    byAuthMethod: emptyAuthBreakdown(),
    emailVerificationTiming: emptyVerificationTimeCounts(),
  };
}

type ProfileFlags = {
  role: string | null;
  premium_override: unknown;
};

function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/\s+/g, ' ').trim().slice(0, 300) || 'unknown error';
}

function fail(error: string): Metric {
  return { ok: false, error };
}

function ok(value: number, prior?: number): Metric {
  return prior === undefined ? { ok: true, value } : { ok: true, value, prior };
}

async function attempt(fn: () => Promise<Metric>): Promise<Metric> {
  try {
    return await fn();
  } catch (err) {
    return fail(errorMessage(err));
  }
}

function inWindow(iso: string, start: Date, end: Date): boolean {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) throw new Error(`unreadable timestamp ${iso}`);
  return at >= start.getTime() && at < end.getTime();
}

function before(iso: string, end: Date): boolean {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) throw new Error(`unreadable timestamp ${iso}`);
  return at < end.getTime();
}

async function listAuthUsers(client: SupabaseClient): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  const seen = new Set<string>();
  for (let page = 1; users.length < MAX_ROWS; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new Error(`auth.users: ${error.message}`);
    const batch = data?.users ?? [];
    for (const user of batch) {
      if (!user.created_at) throw new Error('auth.users row missing created_at');
      if (seen.has(user.id)) throw new Error('auth.users pagination repeated a user');
      seen.add(user.id);
      const record = user as {
        id: string;
        created_at: string;
        email?: string | null;
        email_confirmed_at?: string | null;
        is_anonymous?: boolean;
        deleted_at?: string | null;
        identities?: Array<{
          provider?: string | null;
          created_at?: string | null;
        }> | null;
        app_metadata?: { provider?: string | null } | null;
      };
      const identities = (record.identities ?? [])
        .map((identity) => ({
          provider: String(identity?.provider || '').trim(),
          createdAt: identity?.created_at ?? null,
        }))
        .filter((identity) => identity.provider);
      const providers = identities.map((identity) => identity.provider);
      users.push({
        id: record.id,
        created_at: record.created_at,
        email: record.email ?? null,
        email_confirmed_at: record.email_confirmed_at ?? null,
        is_anonymous: record.is_anonymous === true,
        deleted_at: record.deleted_at ?? null,
        providers,
        identities,
        appProvider: record.app_metadata?.provider ?? null,
      });
    }
    if (batch.length < PAGE) return users;
  }
  throw new Error('auth.users list exceeded 50000 rows');
}

async function loadProfileFlags(
  client: SupabaseClient,
  userIds: string[]
): Promise<Map<string, ProfileFlags>> {
  const flags = new Map<string, ProfileFlags>();
  if (userIds.length === 0) return flags;
  for (let i = 0; i < userIds.length; i += PAGE) {
    const chunk = userIds.slice(i, i + PAGE);
    const { data, error } = await client
      .from('profiles')
      .select('id, role, premium_override')
      .in('id', chunk);
    if (error) {
      // Older schemas may lack role / premium_override. Fall back to id-only.
      if (/column|does not exist|schema cache/i.test(error.message)) {
        const basic = await client.from('profiles').select('id').in('id', chunk);
        if (basic.error) throw new Error(`profiles: ${basic.error.message}`);
        for (const row of basic.data ?? []) {
          flags.set(String((row as { id: string }).id), { role: null, premium_override: null });
        }
        continue;
      }
      throw new Error(`profiles: ${error.message}`);
    }
    for (const row of data ?? []) {
      const record = row as { id: string; role?: unknown; premium_override?: unknown };
      flags.set(String(record.id), {
        role: record.role == null ? null : String(record.role),
        premium_override: record.premium_override ?? null,
      });
    }
  }
  return flags;
}

async function collectTimedEvents(
  client: SupabaseClient,
  table: string,
  idColumn: string,
  userColumn: string,
  filters: Filter[]
): Promise<TimedUserEvent[]> {
  const rows: TimedUserEvent[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const query = applyFilters(
      client
        .from(table)
        .select(`${idColumn}, ${userColumn}, created_at`)
        .order(idColumn, { ascending: true }),
      filters
    );
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    for (const row of batch) {
      const userId = row[userColumn];
      const createdAt = row.created_at;
      if (userId == null || createdAt == null) continue;
      rows.push({
        userId: String(userId),
        createdAt: String(createdAt),
        entityId: row[idColumn] == null ? undefined : String(row[idColumn]),
      });
    }
    if (batch.length < PAGE) return rows;
  }
  throw new Error(`${table} scan exceeded 50000 rows`);
}

type Filter =
  | { op: 'eq'; column: string; value: string | boolean }
  | { op: 'gte'; column: string; value: string }
  | { op: 'lt'; column: string; value: string };

// The query builder's filter methods return a new builder. Keeping this loose
// avoids pinning the call to one generated table type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Filterable = any;

function applyFilters(query: Filterable, filters: Filter[]): Filterable {
  let next = query;
  for (const filter of filters) {
    if (filter.op === 'eq') next = next.eq(filter.column, filter.value);
    else if (filter.op === 'gte') next = next.gte(filter.column, filter.value);
    else next = next.lt(filter.column, filter.value);
  }
  return next;
}

async function exactCount(
  client: SupabaseClient,
  table: string,
  filters: Filter[]
): Promise<number> {
  const query = applyFilters(
    client.from(table).select('id', { count: 'exact', head: true }),
    filters
  );
  const { count, error } = await query;
  if (error) throw new Error(`${table}: ${error.message}`);
  if (count === null || count === undefined) throw new Error(`${table}: count returned null`);
  return count;
}

async function collectIds(
  client: SupabaseClient,
  table: string,
  column: string,
  filters: Filter[]
): Promise<string[]> {
  const ids: string[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const query = applyFilters(
      client.from(table).select(column).order('id', { ascending: true }),
      filters
    );
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    for (const row of rows) ids.push(String(row[column] ?? ''));
    if (rows.length < PAGE) return ids;
  }
  throw new Error(`${table} scan exceeded 50000 rows`);
}

function perUser(analyses: number, active: number): number {
  if (active === 0) return 0;
  return Math.round((analyses / active) * 100) / 100;
}

interface UsersAndAnalyses extends UserMetrics {
  analyses: Metric;
  analysesPerActiveUser: Metric;
  signupConversions: SignupConversionMetrics;
}

function toMembers(
  rows: AuthUser[],
  profiles: Map<string, ProfileFlags>
): SignupMember[] {
  return rows.map((row) => {
    const flags = profiles.get(row.id);
    return {
      id: row.id,
      createdAt: row.created_at,
      confirmedAt: row.email_confirmed_at,
      email: row.email,
      role: flags?.role ?? null,
      premiumOverride: flags?.premium_override ?? null,
      isAnonymous: row.is_anonymous,
      deletedAt: row.deleted_at,
      providers: row.providers,
      identities: row.identities,
      appProvider: row.appProvider,
    };
  });
}

async function collectUsers(
  client: SupabaseClient,
  window: UsageWindow,
  env: NodeJS.ProcessEnv = process.env
): Promise<UsersAndAnalyses> {
  const exactExclusions = configuredExactExclusions(env);
  let listed: AuthUser[] | undefined;
  let listError: string | undefined;
  let profiles = new Map<string, ProfileFlags>();
  try {
    listed = await listAuthUsers(client);
    profiles = await loadProfileFlags(
      client,
      listed.filter((row) => !row.deleted_at && !row.is_anonymous).map((row) => row.id)
    );
  } catch (err) {
    listError = errorMessage(err);
  }

  const accounts = (rows: AuthUser[], end: Date) =>
    rows.filter((row) => !row.deleted_at && !row.is_anonymous && before(row.created_at, end)).length;
  const customerSignups = (rows: AuthUser[], start: Date, end: Date) =>
    rows.filter((row) => {
      if (row.deleted_at || row.is_anonymous) return false;
      if (!inWindow(row.created_at, start, end)) return false;
      const flags = profiles.get(row.id);
      return isCustomerSignup({
        email: row.email,
        role: flags?.role ?? null,
        premiumOverride: flags?.premium_override ?? null,
        exactExclusions,
      });
    }).length;

  const totalAccounts: Metric = listError
    ? fail(listError)
    : ok(accounts(listed!, window.end), accounts(listed!, window.start));
  const newSignups: Metric = listError
    ? fail(listError)
    : ok(
        customerSignups(listed!, window.start, window.end),
        customerSignups(listed!, window.priorStart, window.priorEnd)
      );

  let thisIds: string[] | undefined;
  let priorIds: string[] | undefined;
  let analysisError: string | undefined;
  try {
    thisIds = await collectIds(client, 'chart_analyses', 'user_id', [
      { op: 'gte', column: 'created_at', value: window.start.toISOString() },
      { op: 'lt', column: 'created_at', value: window.end.toISOString() },
    ]);
    priorIds = await collectIds(client, 'chart_analyses', 'user_id', [
      { op: 'gte', column: 'created_at', value: window.priorStart.toISOString() },
      { op: 'lt', column: 'created_at', value: window.priorEnd.toISOString() },
    ]);
  } catch (err) {
    analysisError = errorMessage(err);
  }

  let activeUsers: Metric;
  let returningUsers: Metric;
  let analyses: Metric;
  let analysesPerActiveUser: Metric;
  if (analysisError || !thisIds || !priorIds) {
    const error = analysisError ?? 'chart_analyses query returned nothing';
    activeUsers = fail(error);
    returningUsers = fail(error);
    analyses = fail(error);
    analysesPerActiveUser = fail(error);
  } else {
    const active = new Set(thisIds.filter(Boolean));
    const priorActive = new Set(priorIds.filter(Boolean));
    let returning = 0;
    for (const id of active) if (priorActive.has(id)) returning += 1;
    activeUsers = ok(active.size, priorActive.size);
    returningUsers = ok(returning);
    analyses = ok(thisIds.length, priorIds.length);
    analysesPerActiveUser = ok(perUser(thisIds.length, active.size), perUser(priorIds.length, priorActive.size));
  }

  const proUsers = await attempt(() =>
    exactCount(client, 'profiles', [{ op: 'eq', column: 'is_pro', value: true }]).then((value) => ok(value))
  );

  let signupConversions: SignupConversionMetrics;
  if (listError || !listed) {
    signupConversions = unavailableConversions(listError ?? 'auth.users unavailable');
  } else {
    try {
      const horizonStart = window.priorStart.toISOString();
      const horizonEnd = window.end.toISOString();
      const [archivedSaves, liveSaves, archivedAlerts, liveAlerts] = await Promise.all([
        collectTimedEvents(client, 'analysis_performance_records', 'analysis_id', 'user_id', [
          { op: 'gte', column: 'created_at', value: horizonStart },
          { op: 'lt', column: 'created_at', value: horizonEnd },
        ]),
        collectTimedEvents(client, 'chart_analyses', 'id', 'user_id', [
          { op: 'gte', column: 'created_at', value: horizonStart },
          { op: 'lt', column: 'created_at', value: horizonEnd },
        ]),
        collectTimedEvents(client, 'alert_performance_records', 'alert_id', 'user_id', [
          { op: 'gte', column: 'created_at', value: horizonStart },
          { op: 'lt', column: 'created_at', value: horizonEnd },
        ]),
        collectTimedEvents(client, 'price_alerts', 'id', 'user_id', [
          { op: 'gte', column: 'created_at', value: horizonStart },
          { op: 'lt', column: 'created_at', value: horizonEnd },
        ]),
      ]);
      signupConversions = buildSignupConversions(
        toMembers(listed, profiles),
        [...archivedSaves, ...liveSaves],
        [...archivedAlerts, ...liveAlerts],
        window,
        exactExclusions
      );
    } catch (err) {
      signupConversions = unavailableConversions(errorMessage(err));
    }
  }

  return {
    totalAccounts,
    newSignups,
    activeUsers,
    returningUsers,
    proUsers,
    analyses,
    analysesPerActiveUser,
    signupConversions,
  };
}

async function newsletterChurn(
  client: SupabaseClient,
  start: Date,
  end: Date
): Promise<number> {
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const unsubscribed = await collectIds(client, 'newsletter_subscribers', 'id', [
    { op: 'gte', column: 'unsubscribed_at', value: startIso },
    { op: 'lt', column: 'unsubscribed_at', value: endIso },
  ]);
  const bounced = await collectIds(client, 'newsletter_subscribers', 'id', [
    { op: 'eq', column: 'status', value: 'bounced' },
    { op: 'gte', column: 'updated_at', value: startIso },
    { op: 'lt', column: 'updated_at', value: endIso },
  ]);
  return new Set([...unsubscribed, ...bounced].filter(Boolean)).size;
}

async function collectActivity(
  client: SupabaseClient,
  window: UsageWindow,
  analyses: Metric,
  analysesPerActiveUser: Metric
): Promise<ActivityMetrics> {
  const start = window.start.toISOString();
  const end = window.end.toISOString();
  const priorStart = window.priorStart.toISOString();
  const priorEnd = window.priorEnd.toISOString();

  const [pushAndroid, pushIos, newsletterSubscribed, newsletterNew, newsletterUnsubscribedOrBounced] =
    await Promise.all([
      attempt(() =>
        exactCount(client, 'push_tokens', [
          { op: 'eq', column: 'is_active', value: true },
          { op: 'eq', column: 'platform', value: 'android' },
        ]).then((value) => ok(value))
      ),
      attempt(() =>
        exactCount(client, 'push_tokens', [
          { op: 'eq', column: 'is_active', value: true },
          { op: 'eq', column: 'platform', value: 'ios' },
        ]).then((value) => ok(value))
      ),
      attempt(() =>
        exactCount(client, 'newsletter_subscribers', [
          { op: 'eq', column: 'status', value: 'subscribed' },
        ]).then((value) => ok(value))
      ),
      attempt(async () => {
        const value = await exactCount(client, 'newsletter_subscribers', [
          { op: 'gte', column: 'subscribed_at', value: start },
          { op: 'lt', column: 'subscribed_at', value: end },
        ]);
        const prior = await exactCount(client, 'newsletter_subscribers', [
          { op: 'gte', column: 'subscribed_at', value: priorStart },
          { op: 'lt', column: 'subscribed_at', value: priorEnd },
        ]);
        return ok(value, prior);
      }),
      attempt(async () => {
        const value = await newsletterChurn(client, window.start, window.end);
        const prior = await newsletterChurn(client, window.priorStart, window.priorEnd);
        return ok(value, prior);
      }),
    ]);

  return {
    analyses,
    analysesPerActiveUser,
    pushAndroid,
    pushIos,
    newsletterSubscribed,
    newsletterNew,
    newsletterUnsubscribedOrBounced,
  };
}

export function posthogConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.POSTHOG_PERSONAL_API_KEY?.trim() &&
      env.POSTHOG_PROJECT_ID?.trim() &&
      env.POSTHOG_HOST?.trim()
  );
}

interface HogqlResponse {
  error?: unknown;
  results?: unknown;
}

function countFromCell(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw new Error('PostHog count was not a number');
  return n;
}

export function pairFromHogql(body: unknown): { current: number; prior: number } {
  if (!body || typeof body !== 'object') throw new Error('PostHog returned no body');
  const data = body as HogqlResponse;
  if (data.error) {
    throw new Error(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
  }
  const row = Array.isArray(data.results) ? data.results[0] : undefined;
  if (row === undefined) throw new Error('PostHog returned no row');
  if (Array.isArray(row)) return { current: countFromCell(row[0]), prior: countFromCell(row[1]) };
  if (typeof row === 'object' && row) {
    const record = row as Record<string, unknown>;
    return { current: countFromCell(record.current), prior: countFromCell(record.prior) };
  }
  throw new Error('PostHog row shape was not recognized');
}

function hogqlPair(eventName: string, window: UsageWindow, distinct: boolean): string {
  const start = window.start.toISOString();
  const end = window.end.toISOString();
  const priorStart = window.priorStart.toISOString();
  const priorEnd = window.priorEnd.toISOString();
  const currentPred = `timestamp >= parseDateTimeBestEffort('${start}') AND timestamp < parseDateTimeBestEffort('${end}')`;
  const priorPred = `timestamp >= parseDateTimeBestEffort('${priorStart}') AND timestamp < parseDateTimeBestEffort('${priorEnd}')`;
  const currentExpr = distinct
    ? `count(DISTINCT if(${currentPred}, person_id, NULL))`
    : `countIf(${currentPred})`;
  const priorExpr = distinct
    ? `count(DISTINCT if(${priorPred}, person_id, NULL))`
    : `countIf(${priorPred})`;
  return [
    `SELECT ${currentExpr} AS current, ${priorExpr} AS prior`,
    'FROM events',
    `WHERE event = '${eventName}'`,
    `AND timestamp >= parseDateTimeBestEffort('${priorStart}')`,
    `AND timestamp < parseDateTimeBestEffort('${end}')`,
  ].join(' ');
}

async function hogql(
  env: NodeJS.ProcessEnv,
  name: string,
  query: string,
  fetchImpl: typeof fetch
): Promise<{ current: number; prior: number }> {
  const host = env.POSTHOG_HOST!.trim().replace(/\/+$/, '');
  const projectId = env.POSTHOG_PROJECT_ID!.trim();
  const key = env.POSTHOG_PERSONAL_API_KEY!.trim();
  const response = await fetchImpl(`${host}/api/projects/${encodeURIComponent(projectId)}/query/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: { kind: 'HogQLQuery', query },
      name,
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`PostHog HTTP ${response.status}: ${text.replace(/\s+/g, ' ').slice(0, 180)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('PostHog returned non-JSON');
  }
  return pairFromHogql(parsed);
}

async function posthogMetric(
  env: NodeJS.ProcessEnv,
  name: string,
  query: string,
  fetchImpl: typeof fetch
): Promise<Metric> {
  try {
    const pair = await hogql(env, name, query, fetchImpl);
    return ok(pair.current, pair.prior);
  } catch (err) {
    return fail(errorMessage(err));
  }
}

export async function collectPosthog(
  window: UsageWindow,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<AppAndWebsite> {
  if (!posthogConfigured(env)) {
    return { connected: false, note: POSTHOG_NOT_CONNECTED };
  }
  const [appOpens, appOpenUsers, pageviews, websiteVisitors] = await Promise.all([
    posthogMetric(env, 'chartsignl weekly app opens', hogqlPair('Application Opened', window, false), fetchImpl),
    posthogMetric(
      env,
      'chartsignl weekly app open users',
      hogqlPair('Application Opened', window, true),
      fetchImpl
    ),
    posthogMetric(env, 'chartsignl weekly pageviews', hogqlPair('$pageview', window, false), fetchImpl),
    posthogMetric(env, 'chartsignl weekly website visitors', hogqlPair('$pageview', window, true), fetchImpl),
  ]);
  return { connected: true, appOpens, appOpenUsers, pageviews, websiteVisitors };
}

export async function collectUsageReport(
  client: SupabaseClient,
  window: UsageWindow,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<UsageReportData> {
  const usersAndAnalyses = await collectUsers(client, window, env);
  const { analyses, analysesPerActiveUser, signupConversions, ...users } = usersAndAnalyses;
  const [activity, appAndWebsite] = await Promise.all([
    collectActivity(client, window, analyses, analysesPerActiveUser),
    collectPosthog(window, env, fetchImpl),
  ]);
  const guestQuota = await collectGuestQuotaMetrics(client, window);
  return { users, activity, signupConversions, guestQuota, appAndWebsite };
}

// Production migration 20261213060739. An empty table cannot tell us when tracking began.
const GUEST_EVENTS_START = Date.parse('2026-12-13T06:07:39Z');

export async function collectGuestQuotaMetrics(
  client: SupabaseClient,
  window: UsageWindow
): Promise<GuestQuotaMetrics> {
  const eventCoverage = window.end.getTime() <= GUEST_EVENTS_START ? 'before'
    : window.start.getTime() < GUEST_EVENTS_START ? 'partial'
    : window.priorStart.getTime() < GUEST_EVENTS_START ? 'first_full_week'
    : 'full';

  // One guest_usage insert is required for each successful run. Event writes are
  // best effort and began later. Never add their success rows to the ledger.
  const metric = (event?: 'blocked_analyze' | 'locked_cta', kind?: 'cookie' | 'ip' | 'both') =>
    attempt(async () => {
      if (event && eventCoverage === 'before') return fail('Tracking had not started');
      const column = event ? 'created_at' : 'last_used_at';
      const count = (start: Date, end: Date) => {
        const filters: Filter[] = [
          { op: 'gte', column, value: start.toISOString() },
          { op: 'lt', column, value: end.toISOString() },
        ];
        if (event) filters.push({ op: 'eq', column: 'event_type', value: event });
        if (kind) filters.push({ op: 'eq', column: 'match_kind', value: kind });
        return exactCount(client, event ? 'guest_quota_events' : 'guest_usage', filters);
      };
      const value = await count(window.start, window.end);
      if (event && eventCoverage !== 'full') return ok(value);
      return ok(value, await count(window.priorStart, window.priorEnd));
    });

  // Both events already carry their own reason. Legacy quota_match rows may
  // describe either action, including two different actions by the same visitor.
  const [successfulAnalyses, blockedAnalyzeRequests, matchCookieOnly, matchIpOnly, matchBoth,
    lockedSignupCtaClicks, lockedCtaCookieOnly, lockedCtaIpOnly, lockedCtaBoth] = await Promise.all([
    metric(),
    metric('blocked_analyze'),
    metric('blocked_analyze', 'cookie'),
    metric('blocked_analyze', 'ip'),
    metric('blocked_analyze', 'both'),
    metric('locked_cta'),
    metric('locked_cta', 'cookie'),
    metric('locked_cta', 'ip'),
    metric('locked_cta', 'both'),
  ]);

  return {
    eventCoverage, successfulAnalyses, blockedAnalyzeRequests, matchCookieOnly, matchIpOnly, matchBoth,
    lockedSignupCtaClicks, lockedCtaCookieOnly, lockedCtaIpOnly, lockedCtaBoth,
  };
}
