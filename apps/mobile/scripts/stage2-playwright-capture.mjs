/**
 * Capture real Expo web screenshots for Stage 2 OTP on/off builds.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(
  fs.existsSync(path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../node_modules/playwright')))
    ? 'playwright'
    : 'C:/Users/Art/VScode/chartsignl/node_modules/playwright'
);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.join(__dirname, '..');
const outDir = path.join(__dirname, 'screenshots', 'stage2-app');
fs.mkdirSync(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function serve(distDir, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
        let rel = decodeURIComponent(url.pathname);
        if (rel.endsWith('/')) rel += 'index.html';
        let filePath = path.normalize(path.join(distDir, rel));
        if (!filePath.startsWith(distDir)) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          filePath = path.join(distDir, 'index.html');
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

async function capture(distDir, label, port, expectOtp) {
  const server = await serve(distDir, port);
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [w, h, suffix] of [
      [1280, 900, '1280'],
      [390, 844, '390'],
    ]) {
      const context = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await context.newPage();
      const logs = [];
      page.on('console', (msg) => logs.push(`${msg.type()}: ${msg.text()}`));
      page.on('pageerror', (err) => logs.push(`pageerror: ${err.message}`));
      await page.route('**/*', async (route) => {
        const url = route.request().url();
        if (/supabase\.co\/auth\//i.test(url) || /\/auth\/v1\//i.test(url)) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ access_token: null, user: null }),
          });
          return;
        }
        await route.continue();
      });
      await page.addInitScript(() => {
        const payload = JSON.stringify({
          email: 'pending@example.test',
          userId: 'fixture-user',
          at: Date.now() - 5 * 60_000,
        });
        localStorage.setItem('cs:pending-verification:v1', payload);
      });
      await page.goto(`http://127.0.0.1:${port}/verify-email`, { waitUntil: 'load' });
      await page.waitForTimeout(5000);
      const body = await page.locator('body').innerText().catch(() => '');
      if (!/Check your email/i.test(body)) {
        const file = path.join(outDir, `${label}-debug-${suffix}.png`);
        await page.screenshot({ path: file, fullPage: true });
        throw new Error(
          `verify-email missing expected copy. body=${body.slice(0, 400)} logs=${logs.slice(0, 12).join(' | ')} shot=${file}`
        );
      }
      if (expectOtp) {
        if (!/Enter your 8-digit code/i.test(body)) {
          throw new Error('OTP block missing in OTP-on build');
        }
      } else if (/Enter your 8-digit code/i.test(body)) {
        throw new Error('OTP unexpectedly visible when disabled');
      }
      const file = path.join(outDir, `${label}-${suffix}.png`);
      await page.screenshot({ path: file, fullPage: true });
      console.log('wrote', file);
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
}

await capture(path.join(mobileDir, 'dist-otp-on'), 'verify-email-otp-on', 8771, true);
await capture(path.join(mobileDir, 'dist-otp-off'), 'verify-email-otp-off', 8772, false);
console.log('stage2 screenshots done');
