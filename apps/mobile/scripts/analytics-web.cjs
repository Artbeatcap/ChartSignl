// Runs as a same-origin standalone script on static pages and the Expo shell.
// No third-party code, DOM capture, cookies, replay, identity merging or event queue.
function install(token, endpoint) {
  'use strict';
  if (window.chartAnalytics || location.protocol !== 'https:' ||
      !['www.chartsignl.com', 'chartsignl.com', 'app.chartsignl.com'].includes(location.hostname)) return;
  const preference = 'cs:analytics:v1';
  const ttl = 30 * 86400000;
  const limited = () => navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  const events = new Set([
    'chart_open', 'guest_complete', 'guest_error', 'guest_locked_cta', 'account_click',
    'verification_pending', 'verification_screen_view', 'verification_resend',
    'verification_success', 'verification_link_expired', 'verification_continue_app',
    'verification_change_email', 'otp_submit', 'chart_restored', 'session_return',
    'atlas_complete', 'atlas_error', 'analysis_saved', 'alert_created',
    'checkout_started', 'premium_confirmed',
  ].map(name => 'cs_' + name));
  const pages = new Map([
    ['/', 'landing'], ['/home', 'home'], ['/analyze', 'analyze'], ['/account', 'account'],
    ['/verify-email', 'verify'], ['/premium', 'premium'], ['/history', 'history'],
    ['/alerts', 'alerts'], ['/profile', 'profile'],
    ['/stocks/aapl', 'aapl_guide'], ['/stocks/nvda', 'nvda_guide'],
    ['/ai-support-resistance-levels', 'levels'], ['/how-to-find-support-and-resistance', 'guide'],
  ]);
  let page, last, panel;
  function clearTags() {
    try { sessionStorage.removeItem('cs:campaign:v1'); } catch {}
  }
  function choice() {
    try {
      if (limited()) return 'blocked';
      const raw = localStorage.getItem(preference);
      if (!raw || raw === 'no') return raw;
      const data = JSON.parse(raw);
      if (/^[a-f0-9-]{36}$/.test(data?.id) && data.until > Date.now() && data.until <= Date.now()+ttl) return data.id;
      localStorage.removeItem(preference);
    } catch { return 'blocked'; }
    return null;
  }
  function optedIn() {
    const id = choice();
    if (!id || id === 'blocked' || id === 'no') { clearTags(); return false; }
    return id;
  }
  function send(event, props) {
    try {
      const id = optedIn();
      if (!id) return;
      const body = JSON.stringify({
        api_key: token, distinct_id: id, event,
        properties: { $process_person_profile: false, $geoip_disable: true,
          cs_surface: 'web_v1', ...props },
      });
      void fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        keepalive: true }).catch(() => {});
    } catch { /* Tracking must never block a customer action. */ }
  }
  function capture(name, tags = {}) {
    if (!events.has(name)) return;
    // Revalidate across the global boundary. Reject partial or unrecognized tags.
    const filters = {
      source: /^(levels|instagram|tiktok|youtube|x|brief|landing)$/,
      medium: /^(organic|social|email|site)$/,
      campaign: /^(levels_pilot|daily_levels|start_analysis)$/,
      content: /^(?:(?:nvda|aapl|qqq|spy|tsla)(?:_pivot_\d{4}-\d{2}-\d{2})?|nav|hero|free|pro|footer|tape|other)$/,
    };
    const safe = {};
    if (Object.entries(filters).every(([key, rule]) => typeof tags[key] === 'string' && rule.test(tags[key]))) {
      for (const key of Object.keys(filters)) safe[key] = tags[key];
    }
    send(name, safe);
  }
  function record() {
    if (page && page !== last && optedIn()) {
      last = page;
      send('$pageview', { cs_page: page });
    }
  }
  function decide(allow) {
    try {
      if (limited()) return;
      localStorage.setItem(preference, allow
        ? JSON.stringify({ id: crypto.randomUUID(), until: Date.now() + ttl }) : 'no');
      if (!allow) { clearTags(); last = undefined; }
      render();
      if (allow) record();
    } catch { if (panel) panel.textContent = 'Browser storage unavailable. Analytics are off.'; }
  }
  function render() {
    panel?.remove();
    const state = choice();
    const settings = document.getElementById('cs-privacy-settings');
    if (settings) settings.replaceChildren();
    const mount = document.getElementById('cs-analytics-slot');
    if (!settings && (state || !['landing','analyze','home','guide','levels','aapl_guide','nvda_guide'].includes(page))) return;
    if (page === 'analyze' && !mount) return;
    panel = document.createElement('aside');
    panel.setAttribute('aria-label', 'Optional analytics');
    panel.style.cssText = 'box-sizing:border-box;background:#102b30;color:white;font:14px/1.4 system-ui;padding:12px 16px;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;z-index:1000';
    if (!settings && !mount) panel.style.cssText += ';position:fixed;bottom:0;left:0;right:0;padding-bottom:max(12px,env(safe-area-inset-bottom))';
    const copy = document.createElement('span');
    copy.textContent = settings
      ? (state === 'blocked' ? 'Your browser has disabled analytics.' : optedIn() ? 'Analytics are on.' : 'Analytics are off.')
      : 'Allow optional PostHog analytics for 30 days to help improve signup and chart tools? ';
    if (!settings) {
      const policy = document.createElement('a');
      policy.href = '/privacy#analytics';
      policy.textContent = 'Privacy settings';
      policy.style.cssText = 'color:#9ff5df;text-decoration:underline';
      copy.append(policy);
    }
    panel.append(copy);
    if (state !== 'blocked') {
      for (const allow of [false, true]) {
        if (settings && allow === Boolean(optedIn())) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = allow ? 'Allow analytics' : (settings ? 'Turn off analytics' : 'No thanks');
        button.style.cssText = 'background:#d6f7ef;color:#102b30;font:600 14px system-ui;border:0;border-radius:8px;padding:10px 14px;min-height:44px;cursor:pointer';
        button.onclick = () => decide(allow);
        panel.append(button);
      }
    }
    (settings || mount || document.body).append(panel);
  }
  function visit(path) {
    const next = pages.get(path.replace(/\.html$/, '').replace(/\/$/, '') || '/');
    if (next !== page) last = undefined;
    page = next;
    if (document.body) render();
    record();
  }
  window.chartAnalytics = { has_opted_in_capturing: () => Boolean(optedIn()), capture, visit };
  addEventListener('storage', e => {
    if (e.key !== preference && e.key !== null) return;
    clearTags();
    last = undefined;
    render();
  });
  addEventListener('pageshow', e => { if (e.persisted) render(); });
  addEventListener('DOMContentLoaded', () => visit(location.pathname), { once: true });
}

module.exports = function analyticsAsset(token, region) {
  if (!token) return null;
  if (!/^phc_[A-Za-z0-9_-]{16,}$/.test(token) || !['us', 'eu'].includes(region)) {
    throw new Error('Expected a public PostHog project token and explicit us or eu region.');
  }
  const endpoint = 'https://' + region + '.i.posthog.com/i/v0/e/';
  const source = '(' + install.toString() + ')(' + JSON.stringify(token) + ',' + JSON.stringify(endpoint) + ');';
  const hash = require('node:crypto').createHash('sha256').update(source).digest('hex').slice(0,16);
  return { source, filename: 'cs-analytics-' + hash + '.js' };
};
