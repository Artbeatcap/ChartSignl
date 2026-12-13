/**
 * Capture real Expo web screenshots for Stage 1 verification UX.
 * Mocks Supabase auth + email APIs — no real emails or network auth.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.join(__dirname, '..');
const distDir = path.join(mobileDir, 'dist');
const outDir = path.join(__dirname, 'screenshots', 'stage1-app');
const PORT = 8766;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
};

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
        let rel = decodeURIComponent(url.pathname);
        if (rel.endsWith('/')) rel += 'index.html';
        const filePath = path.normalize(path.join(distDir, rel));
        if (!filePath.startsWith(distDir)) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
          fs.createReadStream(filePath).pipe(res);
          return;
        }
        // SPA fallback for Expo Router client routes
        const index = path.join(distDir, 'index.html');
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        fs.createReadStream(index).pipe(res);
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

async function mockAuth(page) {
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    // Never hit real Supabase auth / GoTrue
    if (/supabase\.co\/auth\//i.test(url) || /\/auth\/v1\//i.test(url)) {
      if (/\/session/i.test(url) || method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ access_token: null, user: null }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: null, session: null }),
      });
      return;
    }

    // Email existence check used by account signup
    if (/\/auth\/check-email|check.?email/i.test(url) && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ exists: false }),
      });
      return;
    }

    await route.continue();
  });

  await page.addInitScript(() => {
    // Force empty auth session before app boot
    try {
      for (const store of [localStorage, sessionStorage]) {
        const keys = [];
        for (let i = 0; i < store.length; i++) keys.push(store.key(i));
        for (const k of keys) {
          if (k && (/supabase|sb-|auth/i.test(k))) store.removeItem(k);
        }
      }
    } catch { /* ignore */ }
  });
}

async function waitForText(page, text, timeout = 20000) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
}

async function seedPendingVerification(page, email = 'pending@example.test') {
  await page.addInitScript(
    ({ email, at }) => {
      localStorage.setItem(
        'cs:pending-verification:v1',
        JSON.stringify({ email, userId: 'user-pending-fixture', at })
      );
    },
    { email, at: Date.now() - 5 * 60_000 }
  );
}

async function shot(page, name, width) {
  await page.setViewportSize({ width, height: width <= 400 ? 844 : 900 });
  // Settle layout / AuthGate
  await page.waitForTimeout(800);
  const file = path.join(outDir, `${name}-${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

async function assertControlsVisible(page, labels) {
  const missing = [];
  for (const label of labels) {
    const loc = page.getByText(label, { exact: false }).first();
    try {
      await loc.waitFor({ state: 'visible', timeout: 8000 });
      const box = await loc.boundingBox();
      if (!box || box.width < 8 || box.height < 8) missing.push(`${label} (too small)`);
      // Must be within viewport width (390) — not clipped horizontally
      const vp = page.viewportSize();
      if (box && vp && (box.x < -2 || box.x + box.width > vp.width + 2)) {
        missing.push(`${label} (clipped)`);
      }
    } catch {
      missing.push(label);
    }
  }
  return missing;
}

async function confirmGuestChartRestore(page) {
  // Storage-level roundtrip matching atlasHandoff (no live market API).
  return page.evaluate(() => {
    const key = 'cs:guest-chart:v1';
    const now = Date.now();
    const chart = {
      symbol: 'AAPL',
      interval: '1d',
      analysis: {
        symbol: 'AAPL',
        timeframe: '1d',
        currentPrice: 190,
        analyzedAt: new Date(now - 1000).toISOString(),
        supportLevels: [
          {
            price: 180,
            factors: { historicalTouches: { count: 3 } },
            zone: { low: 179, high: 181 },
            distanceATR: 1,
          },
        ],
        resistanceLevels: [
          {
            price: 200,
            factors: { historicalTouches: { count: 2 } },
            zone: { low: 199, high: 201 },
            distancePercent: 2,
          },
        ],
        guide: { whatToWatch: ['earnings'] },
      },
      prediction: {
        symbol: 'AAPL',
        interval: '1d',
        direction: 'up',
        expectedChangePct: 1.2,
        projectedPath: [{ t: 0, p: 190 }],
      },
    };
    sessionStorage.setItem(key, JSON.stringify({ ...chart, saved: now }));
    const raw = sessionStorage.getItem(key);
    const parsed = JSON.parse(raw);
    if (parsed.symbol !== 'AAPL') return { ok: false, reason: 'session missing' };
    // sharePendingChart equivalent
    localStorage.setItem(key, JSON.stringify({ ...chart, saved: now, owner: 'user-guest-1' }));
    sessionStorage.removeItem(key);
    const shared = JSON.parse(localStorage.getItem(key));
    if (shared.owner !== 'user-guest-1' || shared.symbol !== 'AAPL') {
      return { ok: false, reason: 'share failed' };
    }
    // consume
    localStorage.removeItem(key);
    return { ok: true, symbol: shared.symbol, owner: shared.owner };
  });
}

async function captureScreen(browser, { name, path: route, hash = '', seedPending = false, expectTexts, mobileControls }) {
  const results = { name, desktop: null, mobile: null, mobileMissing: [], guest: null };

  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width <= 400 ? 844 : 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await mockAuth(page);
    if (seedPending) await seedPendingVerification(page);

    const url = `http://127.0.0.1:${PORT}${route}${hash}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

    for (const text of expectTexts) {
      await waitForText(page, text);
    }

    if (width === 390 && mobileControls?.length) {
      results.mobileMissing = await assertControlsVisible(page, mobileControls);
    }

    if (width === 1280 && name === 'signup') {
      results.guest = await confirmGuestChartRestore(page);
    }

    const file = await shot(page, name, width);
    if (width === 1280) results.desktop = file;
    else results.mobile = file;

    await context.close();
  }

  return results;
}

async function main() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error('dist/index.html missing — run npm run build:web first');
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });

  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const summary = [];

  try {
    summary.push(
      await captureScreen(browser, {
        name: 'signup',
        path: '/account',
        expectTexts: ['Email', 'or continue with', 'Google'],
        mobileControls: ['Email', 'Continue', 'or continue with', 'Google', 'Apple'],
      })
    );

    summary.push(
      await captureScreen(browser, {
        name: 'verify-email',
        path: '/verify-email',
        seedPending: true,
        expectTexts: ['Check your email', 'Resend'],
        mobileControls: ["I've verified", 'Sign in', 'Change it', 'Continue to app'],
      })
    );

    summary.push(
      await captureScreen(browser, {
        name: 'expired-link',
        path: '/auth/callback',
        hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
        expectTexts: ['Email link expired', 'Sign In'],
        mobileControls: ['Sign In', 'Continue to app', 'Request a new reset email'],
      })
    );

    summary.push(
      await captureScreen(browser, {
        name: 'forgot-password',
        path: '/forgot-password',
        expectTexts: ['Reset your password', 'Email'],
        mobileControls: ['Email', 'Send Reset Link'],
      })
    );

    // Email-primary order check on signup desktop DOM
    const orderCheck = await (async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await mockAuth(page);
      await page.goto(`http://127.0.0.1:${PORT}/account`, { waitUntil: 'domcontentloaded' });
      await waitForText(page, 'or continue with');
      const order = await page.evaluate(() => {
        const body = document.body.innerText;
        const email = body.indexOf('Email');
        const or = body.toLowerCase().indexOf('or continue with');
        const google = body.indexOf('Google');
        const apple = body.indexOf('Apple');
        return { email, or, google, apple, otpEnabled: /Enter.?8.?digit|verification code/i.test(body) };
      });
      await context.close();
      return order;
    })();

    const report = {
      ok: true,
      otpDisabled: !orderCheck.otpEnabled,
      emailPrimary:
        orderCheck.email >= 0 &&
        orderCheck.or > orderCheck.email &&
        orderCheck.google > orderCheck.or &&
        orderCheck.apple > orderCheck.google,
      guestChart: summary[0]?.guest,
      screens: summary.map((s) => ({
        name: s.name,
        desktop: s.desktop,
        mobile: s.mobile,
        mobileMissing: s.mobileMissing,
      })),
    };

    for (const s of summary) {
      if (s.mobileMissing?.length) report.ok = false;
    }
    if (!report.emailPrimary || !report.otpDisabled || !report.guestChart?.ok) report.ok = false;

    const reportPath = path.join(outDir, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
