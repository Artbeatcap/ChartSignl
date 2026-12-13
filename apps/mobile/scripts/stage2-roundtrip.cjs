// Run after exporting the OTP-enabled Expo web app into dist-otp-on.
// All HTTP requests are fulfilled locally or blocked. No real signup or email.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..', process.argv[2] || 'dist-otp-on');
const measure = process.argv.includes('--analytics');
const base = measure ? 'https://www.chartsignl.com' : 'https://chart.test';
const email = 'guest+chartsignltest@example.test';
const id = '00000000-0000-4000-a000-000000000001';
const now = new Date().toISOString();
const user = {
  id,
  email,
  created_at: now,
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [{ id, provider: 'email' }],
  role: 'authenticated',
  aud: 'authenticated',
};
const verified = { ...user, email_confirmed_at: now, confirmed_at: now };
const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
const jwt = [
  encode({ alg: 'HS256', typ: 'JWT' }),
  encode({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' }),
  'ZmFrZQ',
].join('.');
const session = {
  user: verified,
  access_token: jwt,
  refresh_token: 'fixture',
  expires_in: 3600,
  token_type: 'bearer',
};
const bars = Array.from({ length: 100 }, (_, i) => ({
  timestamp: Date.now() - (99 - i) * 86400000,
  open: 100,
  high: 102,
  low: 98,
  close: 100 + (i % 2),
  volume: 50000,
}));
async function run(browser, mode, width) {
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    serviceWorkers: 'block',
  });
  ctx.setDefaultTimeout(6000);
  const captured = [];
  const requests = [],
    errors = [],
    otp = [],
    signup = [];
  let runs = 0,
    locked = 0;
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  await ctx.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      k = u.pathname,
      method = req.method();
    if (u.origin === base && !k.startsWith('/api/')) {
      const f = path.resolve(root, '.' + decodeURIComponent(k));
      if (f !== root && !f.startsWith(root + path.sep)) return route.abort();
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({ path: f });
      if (req.isNavigationRequest()) return route.fulfill({ path: path.join(root, 'index.html') });
      return route.abort();
    }
    const headers = {
      'access-control-allow-origin': base,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    const send = (json, status = 200) => route.fulfill({ json, status, headers });
    if (method === 'OPTIONS') return send({});
    if (measure && u.hostname.endsWith('.i.posthog.com')) {
      captured.push({ body: req.postDataJSON(), ref: req.headers().referer });
      return send({ status: 1 });
    }
    requests.push(method + ' ' + k);
    if (k === '/api/analyze-guest/locked-cta') {
      locked++;
      return send({ success: true });
    }
    if (k === '/api/analyze-guest') {
      if (method === 'GET') return send({ remaining: runs || mode === 'locked' ? 0 : 1 });
      runs++;
      const { symbol, interval } = req.postDataJSON();
      return send({
        success: true,
        remaining: 0,
        analysis: {
          symbol,
          timeframe: interval,
          analyzedAt: mode === 'link-delayed' ? new Date(Date.now() - 90 * 60000).toISOString() : now,
          currentPrice: 101,
          supportLevels: [],
          resistanceLevels: [],
          overallConfidence: 70,
        },
        prediction: {
          symbol,
          interval,
          reasoning: [],
          riskFactors: [],
          confidence: 70,
          projectedPath: [],
          direction: 'neutral',
          expectedChangePct: 0,
        },
      });
    }
    if (k.startsWith('/api/market-data/')) return send({ data: bars });
    if (k === '/api/auth/check-email') return send({ exists: false });
    if (k === '/auth/v1/signup') {
      signup.push(u.searchParams.get('redirect_to'));
      return send(user);
    }
    if (k === '/auth/v1/verify') {
      const { type, email, token } = req.postDataJSON();
      otp.push({ type, email, token });
      if (token === '11111111')
        return send({ error_code: 'otp_expired', msg: 'Token has expired or is invalid' }, 403);
      return send(session);
    }
    if (k === '/auth/v1/user') return send(verified);
    if (k === '/api/user/usage')
      return send({ weeklyAnalyses: 0, weeklyPredictions: 0, isPro: false, weeklyLimit: 3 });
    if (k.startsWith('/api/'))
      return send({
        success: true,
        data: [],
        alerts: [],
        user: verified,
        supportLevels: [],
        resistanceLevels: [],
      });
    return route.abort();
  });
  let p = await ctx.newPage();
  try {
    await p.goto(base + '/analyze?symbol=AAPL');
    const text = (s) => p.getByText(s, { exact: true });
    if (measure) {
      await text('Allow analytics').waitFor();
      assert.equal(captured.length, 0);
      await text('Allow analytics').click();
    }
    if (mode === 'locked') await text('Free try used').waitFor();
    else {
      await text('1 free try').waitFor();
      await p.getByTestId('atlas-analyze-cta').click();
      await text('Free try used').waitFor();
    }
    await text('Sign up').click();
    await p.waitForURL('**/account');
    await p.getByPlaceholder('you@example.com').fill(email);
    assert.equal(locked, mode === 'locked' ? 1 : 0);
    if (mode === 'locked') {
      assert.equal(runs, 0);
      assert.deepEqual(errors, []);
      return;
    }
    await text('Continue').click();
    await p.getByPlaceholder(/Create a password/).fill('Local-fixture-123!');
    await p.getByPlaceholder('Re-enter your password').fill('Local-fixture-123!');
    await text('Create Account').click();
    const field = () => p.getByTestId('verify-email-otp-input');
    await field().waitFor();
    assert.deepEqual(signup, [base + '/auth/callback']);
    const snapshot = () => p.evaluate(() => JSON.parse(localStorage.getItem('cs:guest-chart:v1')));
    assert.equal((await snapshot())?.owner, id);
    assert.equal((await snapshot())?.analysis?.symbol, 'AAPL');
    if (mode !== 'link-no-refresh' && mode !== 'otp-no-refresh') {
      await p.reload();
      await field().waitFor();
    }
    if (mode.startsWith('otp')) {
      await field().fill('11111111');
      await text('Verify code').click();
      await p.getByText(/This code may be incorrect or expired/).waitFor();
      await field().fill('01 23-4567');
      assert.equal(await field().inputValue(), '01234567');
      await text('Verify code').click();
      await p.waitForURL('**/analyze');
      assert.deepEqual(otp, [
        { type: 'signup', email, token: '11111111' },
        { type: 'signup', email, token: '01234567' },
      ]);
    } else {
      if (mode === 'link-closed') await p.close();
      if (mode !== 'link-same-tab') p = await ctx.newPage();
      await p.goto(
        base + '/auth/callback#type=signup&access_token=' + jwt + '&refresh_token=fixture'
      );
      await text('Email verified successfully!').waitFor();
      await p.waitForURL('**/analyze');
    }
    await p.getByTestId('guest-chart-restored').waitFor();
    for (const tab of ctx.pages())
      if (tab !== p) {
        assert.equal(
          await tab.getByTestId('guest-chart-restored').count(),
          0,
          'Chart also restored in original tab'
        );
      }
    assert.match(
      await p.getByTestId('guest-chart-restored').innerText(),
      /AAPL.*No extra run used/
    );
    const warning = p.getByTestId('guest-chart-warning');
    assert.match(await warning.innerText(), /Prices may have changed/);
    assert(await warning.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.equal(await snapshot(), null);
    assert.equal(await p.evaluate(() => localStorage.getItem('cs:guest-chart-callback:v1')), null);
    assert.equal(await p.evaluate(() => localStorage.getItem('cs:pending-verification:v1')), null);
    if (measure) {
      const names = captured.map(c => c.body.event);
      for (const event of ['$pageview','cs_guest_complete','cs_account_click','cs_verification_pending',
        'cs_verification_success','cs_chart_restored']) {
        assert(names.includes(event), event + ' missing from ' + names.join(','));
      }
      assert.equal(new Set(captured.map(c => c.body.distinct_id)).size, 1);
      for (const { body, ref } of captured) {
        assert.equal(ref, undefined);
        assert.equal(body.properties.$process_person_profile, false);
        assert.equal(body.properties.$geoip_disable, true);
        for (const value of [email, jwt, id, 'AAPL', 'Local-fixture', '11111111', '01234567', 'access_token', '/auth/callback']) {
          assert(!JSON.stringify(body).includes(value), 'sensitive data in capture');
        }
      }
    }
    assert.equal(runs, 1);
    assert.equal(locked, 0);
    assert.deepEqual(
      requests.filter(
        (s) =>
          s.startsWith('POST /api/') &&
          !['POST /api/levels', 'POST /api/analyze-guest', 'POST /api/auth/check-email'].includes(s)
      ),
      []
    );
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(
      mode,
      width,
      new URL(p.url()).pathname,
      (await p.locator('body').innerText()).slice(0, 350),
      requests.slice(-14),
      errors.slice(0, 3)
    );
    throw e;
  } finally {
    await ctx.close();
  }
}
(async () => {
  assert(fs.existsSync(path.join(root, 'index.html')));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const mode of [
      'link-no-refresh',
      'otp-no-refresh',
      'link-same-tab',
      'link-closed',
      'link-delayed',
      'locked',
      'otp',
      'link',
    ])
      for (const width of [390, 1280]) {
        await run(browser, mode, width);
        console.log('PASS', mode, width);
      }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
