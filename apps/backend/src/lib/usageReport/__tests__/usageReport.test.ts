import assert from 'node:assert/strict';
import '../../__tests__/setupEnv.ts';
import { createClient } from '@supabase/supabase-js';
import { collectGuestQuotaMetrics, collectPosthog } from '../collect.js';
import {
  buildSignupConversions,
  formatConversionRate,
  type SignupMember,
  type TimedUserEvent,
} from '../conversions.js';
import { classifySignupSegment } from '../exclusions.js';
import { failedMetricNames, formatMetric, renderUsageReport } from '../render.js';
import { runUsageReport, type UsageReportDeps } from '../run.js';
import type { UsageReportStore } from '../store.js';
import { POSTHOG_NOT_CONNECTED, type Metric, type UsageReportData } from '../types.js';
import { usageWindow } from '../window.js';
import { createUsageReportRoute } from '../../../routes/usageReport.js';

let passed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  ✓ ${name}`);
    });
}

function metric(value: number, prior?: number): Metric {
  return prior === undefined ? { ok: true, value } : { ok: true, value, prior };
}

function emptyAuthBreakdown(): UsageReportData['signupConversions']['byAuthMethod'] {
  return {
    signups: { email: 0, google: 0, apple: 0, other: 0 },
    confirmed: { email: 0, google: 0, apple: 0, other: 0 },
  };
}

function emptyTiming(): UsageReportData['signupConversions']['emailVerificationTiming'] {
  return {
    under_5m: 0,
    from_5m_to_20m: 0,
    from_20m_to_24h: 0,
    over_24h: 0,
    unconfirmed: 0,
  };
}

function emptyGuestQuota(): UsageReportData['guestQuota'] {
  return {
    eventCoverage: 'partial',
    successfulAnalyses: metric(0, 0),
    lockedCtaCookieOnly: metric(0),
    lockedCtaIpOnly: metric(0),
    lockedCtaBoth: metric(0),
    matchCookieOnly: metric(0, 0),
    matchIpOnly: metric(0, 0),
    matchBoth: metric(0, 0),
    blockedAnalyzeRequests: metric(0, 0),
    lockedSignupCtaClicks: metric(0, 0),
  };
}

function emptyConversions(): UsageReportData['signupConversions'] {
  return {
    signups: metric(0, 0),
    confirmed: metric(0, 0),
    savedAtlas: metric(0, 0),
    createdAlertAfterSave: metric(0, 0),
    confirmedOfSignups: { ok: true, numerator: 0, denominator: 0 },
    savedOfConfirmed: { ok: true, numerator: 0, denominator: 0 },
    alertOfSaved: { ok: true, numerator: 0, denominator: 0 },
    byAuthMethod: emptyAuthBreakdown(),
    emailVerificationTiming: emptyTiming(),
  };
}

function sample(appAndWebsite: UsageReportData['appAndWebsite'] = {
  connected: false,
  note: POSTHOG_NOT_CONNECTED,
}): UsageReportData {
  return {
    users: {
      totalAccounts: metric(4, 3),
      newSignups: metric(1, 0),
      activeUsers: metric(2, 1),
      returningUsers: metric(1),
      proUsers: metric(0),
    },
    activity: {
      analyses: metric(12, 8),
      analysesPerActiveUser: metric(6, 4),
      pushAndroid: metric(1),
      pushIos: metric(0),
      newsletterSubscribed: metric(3),
      newsletterNew: metric(1, 0),
      newsletterUnsubscribedOrBounced: metric(0, 0),
    },
    signupConversions: {
      signups: metric(2, 2),
      confirmed: metric(0, 0),
      savedAtlas: metric(0, 0),
      createdAlertAfterSave: metric(0, 0),
      confirmedOfSignups: { ok: true, numerator: 0, denominator: 2 },
      savedOfConfirmed: { ok: true, numerator: 0, denominator: 0 },
      alertOfSaved: { ok: true, numerator: 0, denominator: 0 },
      byAuthMethod: {
        signups: { email: 2, google: 0, apple: 0, other: 0 },
        confirmed: { email: 0, google: 0, apple: 0, other: 0 },
      },
      emailVerificationTiming: {
        under_5m: 0,
        from_5m_to_20m: 0,
        from_20m_to_24h: 0,
        over_24h: 0,
        unconfirmed: 2,
      },
    },
    guestQuota: emptyGuestQuota(),
    appAndWebsite,
  };
}

const reportedWeek = usageWindow(new Date('2026-12-14T07:10:00-05:00'));

function memoryStore(): UsageReportStore & { rows: Map<string, { status: string; error?: unknown }> } {
  const rows = new Map<string, { status: string; error?: unknown }>();
  return {
    rows,
    async claim(reportKey) {
      if (rows.has(reportKey)) return 'exists';
      rows.set(reportKey, { status: 'building' });
      return 'created';
    },
    async update(reportKey, patch) {
      const current = rows.get(reportKey) ?? { status: 'building' };
      rows.set(reportKey, { ...current, status: patch.status, error: patch.error ?? undefined });
    },
  };
}

await test('a failed metric shows unavailable and the Data problems box, never 0', () => {
  const data = sample();
  data.users.activeUsers = { ok: false, error: 'query failed' };
  const rendered = renderUsageReport(data, reportedWeek);
  assert.match(rendered.html, /Data problems/);
  assert.match(rendered.html, /unavailable — query failed/);
  assert.match(rendered.text, /Data problems/);
  const activeLine = rendered.text.split('\n').find((line) => line.startsWith('Active users:'));
  assert.ok(activeLine, 'missing Active users line');
  assert.match(activeLine, /unavailable — query failed/);
  assert.doesNotMatch(activeLine, /0/);
  assert.match(rendered.text, /Pro users: 0/);
});

await test('failed signup cohort renders auth and timing as unavailable, not zero', () => {
  const data = sample();
  data.signupConversions = emptyConversions();
  data.signupConversions.signups = { ok: false, error: 'auth.users unavailable' };
  data.signupConversions.confirmed = { ok: false, error: 'auth.users unavailable' };
  data.signupConversions.confirmedOfSignups = { ok: false, error: 'auth.users unavailable' };
  data.signupConversions.savedOfConfirmed = { ok: false, error: 'auth.users unavailable' };
  data.signupConversions.alertOfSaved = { ok: false, error: 'auth.users unavailable' };
  const rendered = renderUsageReport(data, reportedWeek);
  assert.match(rendered.text, /Email signups: unavailable — auth\.users unavailable/);
  assert.match(rendered.text, /Email unconfirmed: unavailable — auth\.users unavailable/);
  assert.doesNotMatch(rendered.text, /Email signups: 0/);
  assert.match(rendered.html, /Data problems/);
});

await test('failed guest quota metrics render unavailable instead of zero', () => {
  const data = sample();
  data.guestQuota.successfulAnalyses = { ok: false, error: 'guest_usage: missing' };
  data.guestQuota.matchIpOnly = { ok: false, error: 'guest_quota_events: missing' };
  const rendered = renderUsageReport(data, reportedWeek);
  assert.match(rendered.text, /Successful guest analyses: unavailable — guest_usage: missing/);
  assert.match(rendered.text, /Blocked by IP only: unavailable — guest_quota_events: missing/);
});

await test('PostHog unset says not connected and is not a failed metric', async () => {
  const saved = {
    key: process.env.POSTHOG_PERSONAL_API_KEY,
    project: process.env.POSTHOG_PROJECT_ID,
    host: process.env.POSTHOG_HOST,
  };
  delete process.env.POSTHOG_PERSONAL_API_KEY;
  delete process.env.POSTHOG_PROJECT_ID;
  delete process.env.POSTHOG_HOST;
  try {
    const section = await collectPosthog(reportedWeek, process.env, async () => {
      throw new Error('PostHog fetch should not run when the keys are unset');
    });
    assert.equal(section.connected, false);
    const data = sample(section);
    assert.deepEqual(failedMetricNames(data), []);
    const rendered = renderUsageReport(data, reportedWeek);
    assert.match(rendered.text, /PostHog not connected/);
    assert.match(rendered.text, /not tracked yet/);
    assert.doesNotMatch(rendered.text, /unavailable/);
  } finally {
    if (saved.key === undefined) delete process.env.POSTHOG_PERSONAL_API_KEY;
    else process.env.POSTHOG_PERSONAL_API_KEY = saved.key;
    if (saved.project === undefined) delete process.env.POSTHOG_PROJECT_ID;
    else process.env.POSTHOG_PROJECT_ID = saved.project;
    if (saved.host === undefined) delete process.env.POSTHOG_HOST;
    else process.env.POSTHOG_HOST = saved.host;
  }
});

await test('prior 0 renders as new, and counts under 20 have no percentage', () => {
  assert.equal(formatMetric({ ok: true, value: 5, prior: 0 }), '5 (new)');
  const small = formatMetric({ ok: true, value: 12, prior: 8 });
  assert.equal(small, '12 (+4)');
  assert.equal(small.includes('%'), false);
  assert.equal(formatMetric({ ok: true, value: 30, prior: 20 }), '30 (+50%)');
});

await test('a second call for the same report_key is already_sent and sends nothing', async () => {
  const store = memoryStore();
  const sent: string[] = [];
  process.env.CRON_SECRET = 'test-cron';
  const route = createUsageReportRoute({
    now: () => new Date('2026-12-14T07:10:00-05:00'),
    collect: async () => sample(),
    send: async () => {
      sent.push('sent');
      return { ok: true, statusCode: 202, messageId: 'msg-1' };
    },
    alert: async () => {},
    store,
    recipient: () => 'a@example.com',
  });
  const headers = { 'x-cron-secret': 'test-cron', 'content-type': 'application/json' };
  const first = await route.request('/send', { method: 'POST', headers, body: '{}' });
  assert.equal(first.status, 200);
  const firstBody = (await first.json()) as { success?: boolean; messageId?: string };
  assert.equal(firstBody.success, true);
  assert.equal(firstBody.messageId, 'msg-1');
  const second = await route.request('/send', { method: 'POST', headers, body: '{}' });
  assert.equal(second.status, 200);
  const secondBody = (await second.json()) as { skipped?: string };
  assert.equal(secondBody.skipped, 'already_sent');
  assert.equal(sent.length, 1);
  assert.equal(store.rows.get('2026-W50')?.status, 'sent');
});

await test('a SendGrid non-202 sets status failed and the route is non-2xx', async () => {
  const store = memoryStore();
  process.env.CRON_SECRET = 'test-cron';
  const route = createUsageReportRoute({
    now: () => new Date('2026-12-14T07:10:00-05:00'),
    collect: async () => sample(),
    send: async () => ({ ok: false, statusCode: 403, error: 'SendGrid status 403' }),
    alert: async () => {},
    store,
    recipient: () => 'a@example.com',
  });
  const response = await route.request('/send', {
    method: 'POST',
    headers: { 'x-cron-secret': 'test-cron', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.ok(response.status < 200 || response.status >= 300);
  const body = (await response.json()) as { success?: boolean; error?: string };
  assert.equal(body.success, false);
  assert.match(body.error ?? '', /403/);
  assert.equal(store.rows.get('2026-W50')?.status, 'failed');
});

await test('Monday 2026-12-14 07:10 New York covers the previous Monday through that Monday', () => {
  const window = usageWindow(new Date('2026-12-14T07:10:00-05:00'));
  assert.equal(window.start.toISOString(), '2026-12-07T05:00:00.000Z');
  assert.equal(window.end.toISOString(), '2026-12-14T05:00:00.000Z');
  assert.equal(window.priorStart.toISOString(), '2026-11-30T05:00:00.000Z');
  assert.equal(window.reportKey, '2026-W50');
  assert.equal(window.mondayLabel, 'Dec 7');

  const summer = usageWindow(new Date('2026-07-13T07:10:00-04:00'));
  assert.equal(summer.end.toISOString(), '2026-07-13T04:00:00.000Z');
  assert.equal(summer.start.toISOString(), '2026-07-06T04:00:00.000Z');
});

await test('zero signups render conversion rates as a dash, never 0%', () => {
  const data = sample();
  data.signupConversions = emptyConversions();
  const rendered = renderUsageReport(data, reportedWeek);
  assert.match(rendered.text, /Confirmed of signups: —/);
  assert.match(rendered.text, /Saved analysis of confirmed: —/);
  assert.match(rendered.text, /Alert after save of saved: —/);
  assert.match(rendered.html, />—</);
  assert.doesNotMatch(rendered.text, /Confirmed of signups: 0/);
  assert.equal(formatConversionRate({ ok: true, numerator: 0, denominator: 0 }), '—');
});

await test('signup conversion text and html include counts with denominators', () => {
  const data = sample();
  data.signupConversions = {
    signups: metric(4, 2),
    confirmed: metric(2, 1),
    savedAtlas: metric(1, 0),
    createdAlertAfterSave: metric(1, 0),
    confirmedOfSignups: { ok: true, numerator: 2, denominator: 4 },
    savedOfConfirmed: { ok: true, numerator: 1, denominator: 2 },
    alertOfSaved: { ok: true, numerator: 1, denominator: 1 },
    byAuthMethod: {
      signups: { email: 2, google: 1, apple: 1, other: 0 },
      confirmed: { email: 0, google: 1, apple: 1, other: 0 },
    },
    emailVerificationTiming: {
      under_5m: 0,
      from_5m_to_20m: 0,
      from_20m_to_24h: 0,
      over_24h: 0,
      unconfirmed: 2,
    },
  };
  data.guestQuota = {
    eventCoverage: 'full',
    successfulAnalyses: metric(6, 4),
    lockedCtaCookieOnly: metric(0, 0),
    lockedCtaIpOnly: metric(2, 0),
    lockedCtaBoth: metric(0, 0),
    matchCookieOnly: metric(1, 0),
    matchIpOnly: metric(1, 1),
    matchBoth: metric(1, 0),
    blockedAnalyzeRequests: metric(3, 1),
    lockedSignupCtaClicks: metric(2, 0),
  };
  const rendered = renderUsageReport(data, reportedWeek);
  assert.match(rendered.text, /Signup conversions/);
  assert.match(rendered.text, /Eligible signups: 4 \(\+2\)/);
  assert.match(rendered.text, /Confirmed of signups: 2 \/ 4 \(50%\)/);
  assert.match(rendered.text, /Saved analysis of confirmed: 1 \/ 2 \(50%\)/);
  assert.match(rendered.text, /Alert after save of saved: 1 \/ 1 \(100%\)/);
  assert.match(rendered.text, /Email signups: 2/);
  assert.match(rendered.text, /Google confirmed: 1/);
  assert.match(rendered.text, /Email unconfirmed: 2/);
  assert.match(rendered.text, /Guest quota/);
  assert.match(rendered.text, /Successful guest analyses: 6 \(\+2\)/);
  assert.match(rendered.text, /Blocked analysis requests: 3 \(\+2\)/);
  assert.match(rendered.html, /Signup conversions/);
  assert.match(rendered.html, /Guest quota/);
  assert.match(rendered.html, /2 \/ 4 \(50%\)/);
  assert.doesNotMatch(rendered.text, /@/);
  assert.doesNotMatch(rendered.html, /example\.com|access_token|Bearer/i);
});

await test('+chartsignltest is controlled test; other plus-addresses stay eligible', () => {
  assert.equal(
    classifySignupSegment({ email: 'trader+chartsignltest@gmail.com' }),
    'controlled test'
  );
  assert.equal(classifySignupSegment({ email: 'trader+alerts@gmail.com' }), 'eligible');
  assert.equal(
    classifySignupSegment({
      email: 'exact@gmail.com',
      exactExclusions: new Set(['exact@gmail.com']),
    }),
    'controlled test'
  );
  assert.equal(classifySignupSegment({ email: 'qa@chartsignl.com' }), 'other excluded');
  assert.equal(classifySignupSegment({ email: 'test1@somewhere.com' }), 'other excluded');
  assert.equal(classifySignupSegment({ email: 'friend@gmail.com', role: 'admin' }), 'other excluded');
});

await test('late confirmation, duplicates, multi-alert, and exclusions in cohort math', () => {
  const members: SignupMember[] = [
    {
      id: 'elig-1',
      createdAt: '2026-12-08T12:00:00.000Z',
      confirmedAt: '2026-12-08T13:00:00.000Z',
      email: 'a@gmail.com',
    },
    {
      id: 'late',
      createdAt: '2026-12-09T12:00:00.000Z',
      confirmedAt: '2026-12-15T12:00:00.000Z',
      email: 'b@gmail.com',
    },
    {
      id: 'test-alias',
      createdAt: '2026-12-10T12:00:00.000Z',
      confirmedAt: '2026-12-10T13:00:00.000Z',
      email: 'ops+chartsignltest@gmail.com',
    },
    {
      id: 'excluded-exact',
      createdAt: '2026-12-10T14:00:00.000Z',
      confirmedAt: '2026-12-10T15:00:00.000Z',
      email: 'control@gmail.com',
    },
    {
      id: 'staff',
      createdAt: '2026-12-11T12:00:00.000Z',
      confirmedAt: '2026-12-11T13:00:00.000Z',
      email: 'person@gmail.com',
      role: 'staff',
    },
  ];
  const saves: TimedUserEvent[] = [
    { userId: 'elig-1', createdAt: '2026-12-08T14:00:00.000Z', entityId: 'analysis-1' },
    { userId: 'elig-1', createdAt: '2026-12-08T14:00:00.000Z', entityId: 'analysis-1' },
    { userId: 'test-alias', createdAt: '2026-12-10T16:00:00.000Z', entityId: 'analysis-2' },
  ];
  const alerts: TimedUserEvent[] = [
    { userId: 'elig-1', createdAt: '2026-12-08T15:00:00.000Z', entityId: 'alert-1' },
    { userId: 'elig-1', createdAt: '2026-12-08T16:00:00.000Z', entityId: 'alert-2' },
    { userId: 'test-alias', createdAt: '2026-12-10T17:00:00.000Z', entityId: 'alert-3' },
  ];
  const conversions = buildSignupConversions(
    members,
    saves,
    alerts,
    reportedWeek,
    new Set(['control@gmail.com'])
  );
  assert.equal(conversions.signups.ok && conversions.signups.value, 2);
  assert.equal(conversions.confirmed.ok && conversions.confirmed.value, 1);
  assert.equal(conversions.savedAtlas.ok && conversions.savedAtlas.value, 1);
  assert.equal(
    conversions.createdAlertAfterSave.ok && conversions.createdAlertAfterSave.value,
    1
  );
  assert.deepEqual(conversions.confirmedOfSignups, { ok: true, numerator: 1, denominator: 2 });
  assert.deepEqual(conversions.savedOfConfirmed, { ok: true, numerator: 1, denominator: 1 });
  assert.deepEqual(conversions.alertOfSaved, { ok: true, numerator: 1, denominator: 1 });
  assert.equal(conversions.byAuthMethod.signups.email, 2);
  assert.equal(conversions.byAuthMethod.confirmed.email, 1);
  assert.equal(conversions.emailVerificationTiming.unconfirmed, 1);
  assert.equal(conversions.emailVerificationTiming.from_20m_to_24h, 1);
});

await test('linked Google identity after email signup still counts as email', () => {
  const members: SignupMember[] = [
    {
      id: 'linked',
      createdAt: '2026-12-08T12:00:00.000Z',
      confirmedAt: '2026-12-08T12:02:00.000Z',
      email: 'linked@gmail.com',
      identities: [
        { provider: 'email', createdAt: '2026-12-08T12:00:00.000Z' },
        { provider: 'google', createdAt: '2026-12-09T12:00:00.000Z' },
      ],
    },
  ];
  const conversions = buildSignupConversions(members, [], [], reportedWeek, new Set());
  assert.equal(conversions.byAuthMethod.signups.email, 1);
  assert.equal(conversions.byAuthMethod.signups.google, 0);
  assert.equal(conversions.byAuthMethod.confirmed.email, 1);
  assert.equal(conversions.emailVerificationTiming.under_5m, 1);
});

await test('dry-run sample report keeps send guard and shows conversion section', async () => {
  const store = memoryStore();
  process.env.CRON_SECRET = 'test-cron';
  const route = createUsageReportRoute({
    now: () => new Date('2026-12-14T07:10:00-05:00'),
    collect: async () => sample(),
    send: async () => {
      throw new Error('dry run must not send');
    },
    alert: async () => {},
    store,
    recipient: () => 'a@example.com',
  });
  const response = await route.request('/send', {
    method: 'POST',
    headers: { 'x-cron-secret': 'test-cron', 'content-type': 'application/json' },
    body: JSON.stringify({ dryRun: true }),
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    success?: boolean;
    text?: string;
    subject?: string;
  };
  assert.equal(body.success, true);
  assert.match(body.subject ?? '', /week of Dec 7/);
  assert.match(body.text ?? '', /Signup conversions/);
  assert.match(body.text ?? '', /Eligible signups/);
  assert.equal(store.rows.size, 0);
});

await test('a preview leaves the normal send available exactly once', async () => {
  const store = memoryStore();
  let sends = 0;
  const deps: UsageReportDeps = {
    store,
    now: () => new Date('2026-12-14T07:10:00-05:00'),
    collect: async () => sample(),
    send: async () => {
      sends++;
      return { ok: true, statusCode: 202 };
    },
    recipient: () => 'a@example.com',
    alert: async () => {},
  };
  const preview = await runUsageReport({ dryRun: true }, deps);
  assert.equal(preview.httpStatus, 200);
  assert.match(preview.body.text ?? '', /Confirmed by week end: 0 \(0\)/);
  assert.doesNotMatch(preview.body.html ?? '', /\b0 \(new\)/);
  assert.equal(sends, 0);
  assert.equal(store.rows.size, 0);
  const normal = await runUsageReport({}, deps);
  assert.equal(normal.body.success, true);
  assert.equal(normal.body.skipped, undefined);
  assert.equal(store.rows.get('2026-W50')?.status, 'sent');
  assert.equal((await runUsageReport({}, deps)).body.skipped, 'already_sent');
  assert.equal(sends, 1);
});

await test('normal, forced and failed previews never touch the store, recipient or mail', async () => {
  const calls: string[] = [];
  const forbidden = (name: string): never => {
    calls.push(name);
    throw new Error('unexpected: ' + name);
  };
  const deps: UsageReportDeps = {
    now: () => new Date('2026-12-14T07:10:00-05:00'),
    store: {
      claim: async () => forbidden('claim'),
      update: async () => forbidden('update'),
    },
    collect: async () => {
      const data = sample();
      data.users.activeUsers = { ok: false, error: 'fixture' };
      return data;
    },
    recipient: () => forbidden('recipient'),
    send: async () => forbidden('send'),
    alert: async () => forbidden('alert'),
  };
  for (const force of [false, true]) {
    const preview = await runUsageReport({ dryRun: true, force }, deps);
    assert.equal(preview.httpStatus, 200);
    assert.equal(preview.body.failedMetrics.length, 1);
    assert.match(preview.body.text ?? '', /unavailable/);
    const failure = await runUsageReport({ dryRun: true, force }, {
      ...deps,
      collect: async () => { throw new Error('fixture collection failed'); },
    });
    assert.equal(failure.httpStatus, 500);
    assert.equal(failure.body.error, 'fixture collection failed');
  }
  assert.deepEqual(calls, []);
});

await test('claim failure cannot mark a previously sent report failed', async () => {
  const store = memoryStore();
  store.rows.set('2026-W50', { status: 'sent' });
  store.claim = async () => { throw new Error('fixture claim failed'); };
  const result = await runUsageReport({}, {
    now: () => new Date('2026-12-14T07:10:00-05:00'),
    store,
    collect: async () => sample(),
    recipient: () => null,
    send: async () => { throw new Error('unexpected send'); },
    alert: async () => {},
  });
  assert.equal(result.httpStatus, 500);
  assert.deepEqual(store.rows.get('2026-W50'), { status: 'sent' });
});



// PostgREST counts are simulated at the HTTP boundary. No credentials or network calls.
type GuestFixture = { at: string; action?: string; kind?: string };
function guestClient(rows: GuestFixture[], missing?: string) {
  return createClient('https://fixture.invalid', 'test-only', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input, init) => {
        assert.equal(init?.method, 'HEAD');
        const url = new URL(String(input));
        assert.equal(url.searchParams.get('select'), 'id');
        const ledger = url.pathname.endsWith('/guest_usage');
        const time = ledger ? 'last_used_at' : 'created_at';
        const [from, until] = url.searchParams.getAll(time);
        assert.ok(from.startsWith('gte.') && until.startsWith('lt.'));
        const match = (field: string, value?: string) =>
          !url.searchParams.has(field) || url.searchParams.get(field) === 'eq.' + value;
        const count = rows.filter(r =>
          ledger === !r.action && r.at >= from.slice(4) && r.at < until.slice(3) &&
          match('event_type', r.action) && match('match_kind', r.kind)
        ).length;
        if (missing && url.pathname.endsWith('/' + missing)) return new Response(null, {status: 200});
        return new Response(null, { headers: { 'Content-Range': '*/' + count } });
      },
    },
  });
}

await test('launch week uses complete usage history, with separate blocks and locked clicks', async () => {
  const at = '2026-12-13T07:00:00.000Z';
  const client = guestClient([
    { at: reportedWeek.priorStart.toISOString() },
    { at: reportedWeek.start.toISOString() },
    { at: '2026-12-09T12:00:00.000Z' },
    { at: '2026-12-09T14:00:00.000Z' },
    { at: '2026-12-12T16:00:00.000Z' },
    { at: reportedWeek.end.toISOString() },
    { at, action: 'success' },
    { at, action: 'quota_match', kind: 'ip' },
    { at, action: 'quota_match', kind: 'ip' },
    { at, action: 'blocked_analyze', kind: 'ip' },
    { at, action: 'locked_cta', kind: 'ip' },
    { at, action: 'locked_cta', kind: 'cookie' },
    { at: reportedWeek.end.toISOString(), action: 'blocked_analyze', kind: 'both' },
  ]);
  const g = await collectGuestQuotaMetrics(client, reportedWeek);
  assert.equal(g.eventCoverage, 'partial');
  assert.deepEqual(g.successfulAnalyses, metric(4, 1));
  assert.deepEqual(g.blockedAnalyzeRequests, metric(1));
  assert.deepEqual(g.matchIpOnly, metric(1));
  assert.deepEqual(g.matchCookieOnly, metric(0));
  assert.deepEqual(g.matchBoth, metric(0));
  assert.deepEqual(g.lockedSignupCtaClicks, metric(2));
  assert.deepEqual(g.lockedCtaIpOnly, metric(1));
  assert.deepEqual(g.lockedCtaCookieOnly, metric(1));
  const report = renderUsageReport({ ...sample(), guestQuota: g }, reportedWeek);
  for (const body of [report.text, report.html]) {
    assert.match(body, /Block and click tracking started Dec 13/);
    assert.match(body, /Clicks after IP-only lock/);
    assert.match(body, /Blocked by IP only/);
  }
  assert.match(report.text, /Successful guest analyses: 4 \(\+3\)/);
  assert.match(report.text, /Blocked analysis requests: 1\n/);
});

await test('reports before tracking omit action rows without triggering a failure alert', async () => {
  const period = usageWindow(new Date('2026-12-07T12:10:00Z'));
  const guestQuota = await collectGuestQuotaMetrics(guestClient([]), period);
  const data = { ...sample(), guestQuota };
  assert.equal(guestQuota.eventCoverage, 'before');
  assert.deepEqual(failedMetricNames(data), []);
  const report = renderUsageReport(data, period);
  for (const body of [report.text,report.html]) {
    assert.match(body, /had not started/);
    assert.doesNotMatch(body, /Blocked analysis requests|Signup clicks while locked|Data problems/);
  }
});

await test('event comparisons resume only after two complete weeks', async () => {
  const first = usageWindow(new Date('2026-12-21T12:10:00Z'));
  const second = usageWindow(new Date('2026-12-28T12:10:00Z'));
  const client = guestClient([{at:first.start.toISOString(),action:'blocked_analyze',kind:'both'}]);
  const a = await collectGuestQuotaMetrics(client, first);
  const b = await collectGuestQuotaMetrics(client, second);
  assert.equal(a.eventCoverage, 'first_full_week');
  assert.deepEqual(a.matchBoth, metric(1));
  assert.equal(b.eventCoverage, 'full');
  assert.deepEqual(b.matchBoth, metric(0,1));
  assert.deepEqual(b.lockedCtaBoth, metric(0,0));
});

await test('missing count headers are unavailable and isolated by source', async () => {
  for (const missing of ['guest_usage','guest_quota_events']) {
    const g = await collectGuestQuotaMetrics(guestClient([],missing), reportedWeek);
    assert.equal(g.successfulAnalyses.ok, missing !== 'guest_usage');
    assert.equal(g.blockedAnalyzeRequests.ok, missing !== 'guest_quota_events');
    assert.equal(g.lockedCtaIpOnly.ok, missing !== 'guest_quota_events');
    const report = renderUsageReport({ ...sample(), guestQuota:g }, reportedWeek);
    assert.match(report.text, /count returned null/);
    assert.match(report.html, /Data problems/);
  }
});

await test('pre-signup confirmations cannot count as verified, saved or alerted', () => {
  const member = { id:'u', authMethod: 'email' as const, createdAt:'2026-12-08T13:00:00Z',
    confirmedAt:'2026-12-08T12:59:59Z' };
  const action = { userId:'u', createdAt:'2026-12-08T14:00:00Z' };
  const c = buildSignupConversions([member], [action], [action], reportedWeek, new Set());
  assert.equal(c.byAuthMethod.confirmed.email, 0);
  assert.equal(c.emailVerificationTiming.unconfirmed, 1);
  assert.deepEqual(c.confirmed, metric(0,0));
  assert.deepEqual(c.savedAtlas, metric(0,0));
  assert.deepEqual(c.createdAlertAfterSave, metric(0,0));
});

const configuredPosthog = {
  POSTHOG_PERSONAL_API_KEY: 'fixture-server-secret',
  POSTHOG_PROJECT_ID: '12345', POSTHOG_HOST: 'https://us.posthog.com/',
} as NodeJS.ProcessEnv;

await test('one scoped query counts opted-in browser reach separately from pageviews and sales', async () => {
  let queries = 0;
  const section = await collectPosthog(reportedWeek, configuredPosthog, async (url, init) => {
    queries++;
    assert.equal(url, 'https://us.posthog.com/api/projects/12345/query/');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-server-secret');
    const sql = JSON.parse(String(init?.body)).query.query;
    for (const token of ['cs_surface', 'web_v1', 'distinct_id', 'cs_guest_complete', 'cs_analysis_saved',
      'cs_alert_created', 'cs_premium_confirmed', reportedWeek.start.toISOString(),
      reportedWeek.priorStart.toISOString(), reportedWeek.end.toISOString()]) assert(sql.includes(token));
    return Response.json({ results: [['$pageview', 15, 8, '9', 6], ['cs_guest_complete', 4, 2, 3, 1]] });
  });
  assert.equal(queries, 1);
  const data = sample(section);
  assert.deepEqual(failedMetricNames(data), []);
  const report = renderUsageReport(data, reportedWeek);
  assert.match(report.text, /Website pageviews: 15/);
  assert.match(report.text, /Website browsers: 9/);
  assert.match(report.text, /Completed a guest analysis: 3/);
  assert.match(report.text, /Restored a chart: 0/);
  assert.doesNotMatch(report.text, /App opens/);
  assert.match(report.html, /opted-in browser/);
  assert.match(report.html, /Started checkout/);
});

await test('PostHog errors, malformed counts and timeout are unavailable without leaking credentials', async () => {
  for (const fetcher of [
    async () => new Response('fixture-server-secret', { status: 403 }),
    async () => Response.json({ results: [['$pageview', '', 1, 1, 1]] }),
    async () => Response.json({ results: [['$pageview', -1, 1, 1, 1]] }),
    async () => Response.json({ error: 'fixture-server-secret', results: [] }),
    async () => { throw new Error('fixture-server-secret'); },
  ]) {
    const data = sample(await collectPosthog(reportedWeek, configuredPosthog, fetcher));
    assert.deepEqual(failedMetricNames(data), ['PostHog query']);
    const rendered = renderUsageReport(data, reportedWeek);
    assert.match(rendered.text, /PostHog query: unavailable/);
    assert.doesNotMatch(rendered.html + rendered.text, /fixture-server-secret/);
  }
});

await test('never send personal keys to an ingestion host or an unknown project host', async () => {
  for (const host of ['https://us.i.posthog.com', 'https://example.test', 'http://us.posthog.com']) {
    let called = false;
    const section = await collectPosthog(reportedWeek, { ...configuredPosthog, POSTHOG_HOST: host },
      async () => { called = true; throw new Error(); });
    assert.equal(called, false);
    assert.deepEqual(failedMetricNames(sample(section)), ['PostHog query']);
  }
});
console.log(`usageReport tests: ${passed} passed`);
