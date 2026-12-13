// All requests are fulfilled by Playwright. No contact with ChartSignl or PostHog.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const adapter = require('./analytics-web.cjs');
const origin = 'https://www.chartsignl.com';
const project = 'phc_localtestonlynotarealtoken';
assert.equal(adapter('', 'us'), null);
assert.throws(() => adapter('phx_private_test_only', 'us'));
assert.throws(() => adapter(project, 'xx'));
assert.match(adapter(project, 'eu').source, /eu\.i\.posthog\.com/);
const asset = adapter(project, 'us');

async function check(browser, mode, width) {
  const context = await browser.newContext({ viewport: {width,height:800}, serviceWorkers:'block' });
  context.setDefaultTimeout(4000);
  const events = [], errors = [];
  await context.addInitScript(mode => {
    if (mode === 'gpc') Object.defineProperty(navigator,'globalPrivacyControl',{value:true});
    if (mode === 'dnt') Object.defineProperty(navigator,'doNotTrack',{value:'1'});
    if (mode === 'blocked') Object.defineProperty(window,'localStorage',{get(){ throw Error('denied'); }});
  },mode);
  await context.route('**/*',route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin && url.pathname === '/' + asset.filename) {
      return route.fulfill({contentType:'application/javascript',body:asset.source});
    }
    if (url.origin === origin && request.isNavigationRequest()) {
      return route.fulfill({contentType:'text/html',body:'<html><head><script src="/' + asset.filename +
        '"></script></head><body>' + (url.pathname === '/privacy' ? '<div id="cs-privacy-settings">Off</div>' : '') + '</body></html>'});
    }
    if (url.href === 'https://us.i.posthog.com/i/v0/e/') {
      if (request.method() === 'POST') events.push(request.postDataJSON());
      return route.fulfill({json:{status:1},headers:{'access-control-allow-origin':origin,
        'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type'}});
    }
    return route.abort();
  });
  try {
    const p = await context.newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(origin + '/?email=never-send@example.org#access_token=fake');
    assert.deepEqual(events, []);
    if (mode === 'allow') {
      const post = p.waitForResponse(r => r.request().method() === 'POST');
      await p.getByText('Allow analytics').click();
      await post;
      assert.equal(events.length,1);
      assert.equal(events[0].properties.cs_page,'landing');
      assert(!JSON.stringify(events).includes('never-send'));
      await p.evaluate(() => {
        window.chartAnalytics.visit('/');
        window.chartAnalytics.capture('cs_bad_event', {email:'no'});
        sessionStorage.setItem('cs:campaign:v1','fixture');
      });
      const next = p.waitForResponse(r => r.request().method() === 'POST');
      await p.evaluate(() => window.chartAnalytics.capture('cs_guest_complete',{source:'some-name',email:'no'}));
      await next;
      assert.equal(events[1].properties.source, undefined);
      assert.equal(events[1].properties.email, undefined);
      const other = await context.newPage();
      await other.goto(origin + '/privacy');
      await other.getByText('Turn off analytics').click();
      assert.equal(await other.evaluate(() => localStorage.getItem('cs:analytics:v1')), 'no');
      await p.waitForFunction(() => !sessionStorage.getItem('cs:campaign:v1'));
      await p.evaluate(() => window.chartAnalytics.capture('cs_chart_open'));
      await p.reload();
      assert.equal(events.length,2);
      await other.close();
    } else {
      if (mode === 'decline') {
        await p.getByText('No thanks').click();
        await p.reload();
      }
      if (mode === 'expired') {
        await p.evaluate(() => localStorage.setItem('cs:analytics:v1',JSON.stringify({id:crypto.randomUUID(),until:1})));
        await p.reload();
        assert.equal(await p.evaluate(() => localStorage.getItem('cs:analytics:v1')),null);
      } else assert.equal(await p.getByText('Allow analytics').count(),0);
      await p.evaluate(() => window.chartAnalytics.capture('cs_chart_open'));
      await p.goto(origin + '/auth/callback?code=secret');
      assert.equal(await p.getByText('Allow analytics').count(),0);
      assert.equal(events.length,0);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',mode,width);
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    for (const width of [390,1280]) for (const mode of ['allow','decline','gpc','dnt','blocked','expired']) {
      await check(browser,mode,width);
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
