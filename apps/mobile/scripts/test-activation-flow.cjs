// Run from apps/mobile with node --test scripts/test-activation-flow.cjs.
// Real React state, effects, AnalyzeScreen, guest handoff and campaign code.
// All rendering surfaces and external services are in-memory test doubles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { createRoot } = require('react-dom/client');
const act = React.act || require('react-dom/test-utils').act;

// Only load code explicitly allowed in the fixture. In particular this never
// initializes Expo, a Supabase session, market data or a real analytics client.
function load(file, deps = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: file, compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    },
  });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, id => {
    if (!Object.hasOwn(deps, id)) throw new Error('Unexpected module: ' + id);
    return deps[id];
  });
  return exports;
}

// React DOM runs the real mount/unmount lifecycle. Native components retain
// their props and render just child components, so no browser DOM is required.
const mounted = new Set();
function components(names) {
  return Object.fromEntries(names.split(' ').map(name => [name, function Placeholder(props) {
    React.useLayoutEffect(() => {
      const entry = { name, props };
      mounted.add(entry);
      return () => mounted.delete(entry);
    });
    return React.Children.toArray(props.children).filter(React.isValidElement);
  }]));
}
function find(name, predicate = () => true) {
  const results = [...mounted].filter(x => x.name === name && predicate(x.props));
  assert.equal(results.length, 1, 'Expected exactly one matching ' + name);
  return results[0].props;
}

const support = {
  id: 'fixture', type: 'support', price: 99, strength: 'strong', distancePercent: 1,
  zone: {low: 98, high: 100}, factors: {historicalTouches: {count: 2}}, confluenceScore: 70,
};
const colors = new Proxy({}, { get: () => ({}) });
const core = {
  FREE_ANALYSIS_LIMIT: 3, FREE_PREDICTION_LIMIT: 3, CHART_COLORS: {},
  CHART_INTERVAL_OPTIONS: [{ value: '3mo', label: '3M' }, { value: '1y', label: '1Y' }],
};
const fixture = { user: null, session: null, isEmailVerified: true, isInitialized: true };
const handoff = load('lib/atlasHandoff.ts');
const router = { replace: route => routes.push(route), push: route => routes.push(route) };
const routes = [], calls = [], events = [];
let params, guestDelay;
const AnalyzeScreen = load('app/(tabs)/analyze.tsx', {
  react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
  'react-native': {
    ...components('View Text TouchableOpacity ScrollView ActivityIndicator Image'),
    Platform: { OS: 'web' }, StyleSheet: { create: styles => styles },
    useWindowDimensions: () => ({height: 800}), Animated: { Value: class {} },
  },
  'react-native-safe-area-context': components('SafeAreaView'),
  'expo-router': { useRouter: () => router, useLocalSearchParams: () => params },
  '@expo/vector-icons': components('Ionicons'), 'expo-secure-store': {}, 'expo-haptics': {},
  '../../../assets/icon.png': 0, '@chartsignl/core': core,
  '../../theme': { colors, typography: {}, spacing: {}, borderRadius: {}, shadows: {} },
  '../../components': components('Button Card SymbolSearch StockChart ChartViewport EmailVerificationBanner PredictionSummary DataFreshnessBadge DataFreshnessSheet LevelDetailSheet'),
  '../../components/education': components('InfoButton AnalysisEducationFooter'),
  '../../components/chart': components('ChartLayerToggles'),
  '../../store/chartLayerStore': { useChartLayers: () => ({ levels: true }) },
  '../../store/authStore': { useAuthStore: () => fixture },
  '../../store/onboardingStore': { useOnboardingStore: select => select({answers: {}}) },
  '../../hooks/useAlerts': { useActiveAlerts: () => ({data: []}), useCreateAlert: () => ({}), useDeleteAlert: () => ({}) },
  '../../lib/marketData': { formatPrice: String, calculatePriceChange: () => ({changePercent: 0}) },
  '../../lib/chartAnalysis': { detectTrend: () => ({trend: 'neutral', strength: 0}) },
  '../../lib/chartViewport': {}, '../../lib/atlasError': {friendlyAtlasError: String},
  '../../lib/apiConfig': { API_URL: 'https://fixture.invalid' },
  '../../lib/usage': load('lib/usage.ts', { '@chartsignl/core': core }),
  '../../lib/atlasHandoff': handoff,
  '../../lib/growthEvents': load('lib/growthEvents.ts'),
  '../../lib/api': {
    async runGuestAnalyze(symbol, interval) {
      calls.push(['guest', symbol, interval]);
      if (guestDelay) await guestDelay;
      return {
        success: true,
        analysis: { symbol, timeframe: interval, analyzedAt: new Date().toISOString(),
          supportLevels: [support], resistanceLevels: [], currentPrice: 100, overallConfidence: 70 },
        prediction: { symbol, interval, projectedPath: [], direction: 'neutral', expectedChangePct: 0 },
      };
    },
    async createPrediction() { calls.push(['paid']); throw new Error('Unexpected analysis'); },
  },
  '@tanstack/react-query': {
    useQueryClient: () => ({}),
    useQuery({queryKey: [name], enabled}) {
      if (enabled === false) return {};
      if (name === 'marketData') return {data: {data: [{close: 100, timestamp: 1000}]}};
      if (name === 'guestAnalyzeStatus') return {data: {remaining: calls.length ? 0 : 1}, refetch: async () => {}};
      if (name === 'usage') return {data: {isPro: false}};
      return {};
    },
  },
}).default;

test('guest deep link → Atlas → account CTA → authenticated chart with no second run', async t => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.fetch = () => { throw new Error('Network disabled'); };
  const storage = new Map();
  const shared = new Map();
  const key = 'cs:guest-chart:v1';
  const store = map => ({
    setItem: (k,v) => map.set(k,v), getItem: k => map.get(k) ?? null, removeItem: k => map.delete(k),
  });
  global.window = {
    HTMLIFrameElement: class {},
    sessionStorage: store(storage), localStorage: store(shared),
    chartAnalytics: { has_opted_in_capturing: () => true, capture: (name, tags) => events.push({name, tags}) },
  };
  const ownerDocument = window.document = {addEventListener() {}, defaultView: window};
  const root = createRoot({nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {}});
  t.after(() => act(() => root.unmount()));
  function open(search, key) {
    window.location = new URL('/analyze' + search, 'https://fixture.invalid');
    params = Object.fromEntries(window.location.searchParams);
    act(() => root.render(React.createElement(AnalyzeScreen, {key})));
  }
  open('?symbol=NVDA&utm_source=levels&utm_medium=organic&utm_campaign=levels_pilot&utm_content=nvda', 'guest');
  assert.equal(find('StockChart').symbol, 'NVDA');
  const oneYear = find('TouchableOpacity', p => p.children?.props?.children === '1Y');
  act(() => oneYear.onPress());
  const ask = find('Button', p => p.testID === 'atlas-analyze-cta');
  assert.ok(!ask.disabled);
  await act(() => ask.onPress());
  assert.equal(find('StockChart').supportLevels[0].price, 99);
  assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
  assert.ok(!storage.has('cs:guest-chart:v1'), 'no chart persisted before account CTA');
  await t.test('signup after a completed free run never counts as a locked signup', async () => {
    const savedFetch = global.fetch, start = events.length, routeStart = routes.length;
    const pings = [];
    global.fetch = async url => { pings.push(url); };
    try {
      const header = find('TouchableOpacity', p => p.children?.props?.children === 'Sign up');
      const primary = find('Button', p => p.testID === 'atlas-analyze-cta');
      assert.equal(primary.title, 'Create a free account');
      act(() => header.onPress());
      await act(() => primary.onPress());
      assert.deepEqual(events.slice(start).map(e => e.name), ['cs_account_click', 'cs_account_click']);
      assert.deepEqual(pings, []);
      assert.equal(routes.length, routeStart + 2);
    } finally {
      global.fetch = savedFetch;
      routes.length = routeStart;
      events.length = start;
      storage.delete(key);
    }
  });
  const signup = find('Button', p => p.testID !== 'atlas-analyze-cta' && /account|sign up/i.test(p.title));
  act(() => signup.onPress());
  assert.deepEqual(routes, ['/(onboarding)/account']);
  assert.ok(storage.has('cs:guest-chart:v1'), 'signup should stage the guest result');
  const staged = storage.get('cs:guest-chart:v1');
  act(() => root.render(null));
  fixture.user = {id: 'fixture'};
  fixture.session = {user: fixture.user, access_token: 'fixture-only'};
  open('', 'member');
  const chart = find('StockChart');
  assert.equal(chart.symbol, 'NVDA');
  assert.equal(chart.interval, '1y');
  assert.equal(chart.supportLevels[0].price, 99);
  assert.match(find('Text', p => p.testID === 'guest-chart-restored').children.join(''), /No extra run/);
  assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
  assert.ok(!storage.has('cs:guest-chart:v1'), 'single-use handoff');
  for (const name of ['cs_guest_complete','cs_account_click','cs_chart_restored']) {
    assert.equal(events.find(e => e.name === name)?.tags.content, 'nvda', 'attributed ' + name);
  }
  // A new ticker on the same mounted tab must clear both layers.
  open('?symbol=SPY', 'member');
  assert.equal(find('StockChart').symbol, 'SPY');
  assert.equal(find('StockChart').showPrediction, false);
  assert.deepEqual(find('StockChart').supportLevels, []);
  // Explicit deep link also wins during a fresh post-auth mount.
  storage.set('cs:guest-chart:v1', staged);
  open('?symbol=QQQ', 'explicit');
  assert.equal(find('StockChart').symbol, 'QQQ');
  assert.equal(find('StockChart').showPrediction, false);
  assert.deepEqual(find('StockChart').supportLevels, []);
  assert.ok(!storage.has('cs:guest-chart:v1'));
  function stageSignup() {
    storage.set(key, staged);
    handoff.sharePendingChart(fixture.user.id);
    assert.equal(storage.has(key), false);
    assert.equal(JSON.parse(shared.get(key)).saved, JSON.parse(staged).saved);
  }
  await t.test('tab A can reopen verification and sync before tab B consumes the guest chart', async () => {
    stageSignup();
    fixture.session = null;
    fixture.isEmailVerified = false;
    fixture.setShowEmailVerificationModal = visible => { fixture.showEmailVerificationModal = visible; };
    open('', 'pending');
    assert.equal(find('StockChart').symbol, 'NVDA');
    assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
    const verify = find('Button', p => p.testID === 'atlas-analyze-cta');
    assert.match(verify.title, /verify email/i);
    assert.ok(!verify.disabled);
    await act(() => verify.onPress());
    open('', 'pending');
    find('EmailVerificationBanner', p => p.variant === 'modal');
    assert.deepEqual(routes, ['/(onboarding)/account']);
    const before = events.filter(e => e.name === 'cs_session_return').length;
    fixture.session = {user: fixture.user};
    fixture.isEmailVerified = true;
    open('', 'pending');
    assert.equal(find('StockChart').symbol, 'NVDA');
    assert.ok(shared.has(key), 'auth sync in tab A must not consume the chart before tab B mounts');
    const tabA = window.sessionStorage;
    try {
      window.sessionStorage = store(new Map());
      open('', 'verification-tab');
      assert.equal(find('StockChart').symbol, 'NVDA');
      assert.equal(find('StockChart').supportLevels[0].price, 99);
      assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
      assert.equal(events.filter(e => e.name === 'cs_session_return').length, before + 1);
      assert.equal(shared.has(key), false);
    } finally { window.sessionStorage = tabA; }
  });
  await t.test('sign in on the original device after verifying elsewhere', () => {
    stageSignup();
    fixture.session = null;
    fixture.isEmailVerified = false;
    open('', 'waiting-desktop');
    act(() => find('TouchableOpacity', p => p.testID === 'verification-sign-in').onPress());
    assert.equal(routes.at(-1), '/(onboarding)/account');
    assert.equal(fixture.showEmailVerificationModal, false);
    assert.ok(shared.has(key));
    fixture.session = {user: fixture.user};
    fixture.isEmailVerified = true;
    open('', 'signed-in-desktop');
    assert.equal(find('StockChart').symbol, 'NVDA');
    assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
    assert.equal(shared.has(key), false);
  });
  await t.test('pending peek preserves TTL, mismatched users cannot resume, logout clears both stores', () => {
    stageSignup();
    const original = shared.get(key);
    assert.equal(handoff.peekChart(Date.now(), fixture.user.id).symbol, 'NVDA');
    assert.equal(handoff.consumeChart(Date.now(), 'another-account'), null);
    assert.equal(shared.get(key), original);
    storage.set(key, staged);
    handoff.clearHandoff();
    assert.ok(!storage.has(key) && !shared.has(key));
    stageSignup();
    assert.equal(handoff.peekChart(JSON.parse(staged).saved + 24 * 60 * 60_000, fixture.user.id), null);
    assert.ok(!shared.has(key));
  });
  await t.test('90-minute email delay restores the original layers once with a dated warning', () => {
    const old = JSON.parse(staged);
    old.saved = Date.now() - 90 * 60_000;
    old.analysis.analyzedAt = new Date(old.saved).toISOString();
    storage.set(key, JSON.stringify(old));
    handoff.sharePendingChart(fixture.user.id);
    const before = calls.length;
    fixture.session = {user: fixture.user};
    fixture.isEmailVerified = true;
    open('', 'delayed-return');
    assert.equal(find('StockChart').supportLevels[0].price, 99);
    assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
    assert.match(find('Text', p => p.testID === 'guest-chart-warning').children, /Prices may have changed/);
    assert.equal(calls.length, before);
    assert.ok(!shared.has(key) && !storage.has(key));
  });
  await t.test('both clocks expire independently at 24 hours, including after late signup', () => {
    const start = Date.UTC(2026, 11, 12, 16);
    const day = 86_400_000;
    const old = JSON.parse(staged);
    old.analysis.analyzedAt = new Date(start).toISOString();
    handoff.rememberChart(old, start);
    handoff.sharePendingChart(fixture.user.id, start + day - 1000);
    assert.equal(handoff.peekChart(start + day - 1, fixture.user.id).prediction.symbol, 'NVDA');
    assert.equal(handoff.peekChart(start + day, fixture.user.id), null);
    handoff.rememberChart(old, start + day - 5000);
    const expired = handoff.consumeChart(start + day, fixture.user.id);
    assert.equal(expired.analysis, null);
    assert.equal(expired.prediction, null);
    old.analysis.analyzedAt = new Date(start + day + 61_000).toISOString();
    handoff.rememberChart(old, start + day);
    assert.equal(handoff.consumeChart(start + day)?.analysis, null);
  });
  await t.test('malformed shared levels cannot crash the chart on restore', () => {
    stageSignup();
    const entry = JSON.parse(shared.get(key));
    delete entry.analysis.supportLevels[0].factors;
    shared.set(key, JSON.stringify(entry));
    const chart = handoff.consumeChart(Date.now(), fixture.user.id);
    assert.equal(chart.analysis, null);
    assert.equal(chart.prediction, null);
    assert.ok(!shared.has(key));
  });
  await t.test('timer removes an expired chart without an additional navigation', () => {
    const saved = JSON.parse(staged).saved;
    const initial = Date.now;
    let callback;
    try {
      window.setTimeout = (fn, delay) => {
        assert.equal(delay, (24 * 60 - 5) * 60_000);
        callback = fn;
      };
      storage.set(key, staged);
      handoff.sharePendingChart(fixture.user.id, saved + 5 * 60_000);
      assert.ok(shared.has(key));
      Date.now = () => saved + 24 * 60 * 60_000;
      callback();
      assert.ok(!shared.has(key));
    } finally {
      Date.now = initial;
      delete window.setTimeout;
    }
  });
  await t.test('direct navigation overrides a pending shared chart', () => {
    stageSignup();
    open('?symbol=QQQ', 'explicit-new');
    assert.equal(find('StockChart').symbol, 'QQQ');
    assert.ok(!shared.has(key));
  });
  await t.test('same-tab verification reload keeps the original chart until the session exists', () => {
    stageSignup();
    fixture.session = null;
    fixture.isEmailVerified = false;
    fixture.showEmailVerificationModal = false;
    open('', 'pending-before-reload');
    assert.equal(find('StockChart').symbol, 'NVDA');
    assert.equal(JSON.parse(shared.get(key)).saved, JSON.parse(staged).saved);
    act(() => root.render(null));
    fixture.session = {user: fixture.user};
    fixture.isEmailVerified = true;
    open('', 'after-callback');
    assert.equal(find('StockChart').symbol, 'NVDA');
    assert.equal(find('StockChart').interval, '1y');
    assert.equal(find('PredictionSummary').prediction.symbol, 'NVDA');
    assert.equal(shared.has(key), false);
    open('', 'later-remount');
    assert.equal(find('StockChart').showPrediction, false);
  });
  await t.test('manual timeframe change while pending retires the old handoff', () => {
    stageSignup();
    fixture.session = null;
    fixture.isEmailVerified = false;
    open('', 'pending-change');
    act(() => find('TouchableOpacity', p => p.children?.props?.children === '3M').onPress());
    assert.equal(shared.has(key), false);
    fixture.session = {user: fixture.user};
    fixture.isEmailVerified = true;
    open('', 'pending-change');
    assert.equal(find('StockChart').interval, '3mo');
    assert.equal(find('StockChart').showPrediction, false);
  });
  assert.deepEqual(calls, [['guest','NVDA','1y']]);
  await t.test('stale handoff is discarded, including both result layers', () => {
    storage.set('cs:guest-chart:v1', JSON.stringify({...JSON.parse(staged), saved: Date.now() - 24 * 60 * 60_000}));
    fixture.isEmailVerified = true;
    fixture.session = {user: fixture.user};
    fixture.showEmailVerificationModal = false;
    open('', 'expired');
    assert.notEqual(find('StockChart').symbol, 'NVDA');
    assert.equal(find('StockChart').showPrediction, false);
    assert.deepEqual(find('StockChart').supportLevels, []);
    assert.ok(!storage.has('cs:guest-chart:v1'));
  });
  await t.test('pre-existing guest lock sends one ping and still navigates on repeated clicks', async () => {
    const savedFetch = global.fetch, start = events.length, routeStart = routes.length;
    const pings = [];
    fixture.user = fixture.session = null;
    // The earlier guest run exhausted quota. This new mount has no result.
    assert.ok(calls.length);
    global.fetch = async (url, options) => { pings.push([url, options.method]); };
    try {
      open('?symbol=NVDA', 'already-locked');
      const header = find('TouchableOpacity', p => p.children?.props?.children === 'Sign up');
      const primary = find('Button', p => p.testID === 'atlas-analyze-cta');
      act(() => header.onPress());
      await act(() => primary.onPress());
      assert.deepEqual(pings, [['https://fixture.invalid/api/analyze-guest/locked-cta', 'POST']]);
      assert.equal(events.slice(start).filter(e => e.name === 'cs_guest_locked_cta').length, 1);
      assert.equal(routes.length, routeStart + 2);
    } finally {
      global.fetch = savedFetch;
      storage.delete(key);
    }
  });
  await t.test('a slow response cannot attach NVDA levels to a different ticker', async () => {
    fixture.user = fixture.session = null;
    calls.length = 0;
    let release, pending;
    guestDelay = new Promise(resolve => { release = resolve; });
    open('?symbol=NVDA', 'new-guest');
    const ask = find('Button', p => p.testID === 'atlas-analyze-cta');
    act(() => { pending = ask.onPress(); });
    open('?symbol=TSLA', 'new-guest');
    await act(async () => { release(); await pending; });
    assert.deepEqual(calls, [['guest','NVDA','3mo']]);
    assert.equal(find('StockChart').symbol, 'TSLA');
    assert.equal(find('StockChart').showPrediction, false);
    assert.deepEqual(find('StockChart').supportLevels, []);
  });
});

test('profile updates match the backend allowlist and leave skipped fields alone', () => {
  global.window = { location: new URL('https://fixture.invalid/') };
  const {onboardingFields, confirmationRedirect} = load('lib/atlasHandoff.ts');
  assert.deepEqual(onboardingFields({}), {});
  assert.deepEqual(onboardingFields({tradingStyle:'swing',experienceLevel:'beginner',stressReducer:null}),
    {trading_style:'swing', experience_level:'beginner', onboarding_completed:true});
  assert.deepEqual(confirmationRedirect(),{emailRedirectTo:'https://fixture.invalid/auth/callback'});
  delete global.window;
  assert.deepEqual(confirmationRedirect(),{emailRedirectTo:'chartsignl://auth/callback'});
});

test('campaign capture requires consent, ignores untrusted parameters and respects opt-out', () => {
  const { trackJourney } = load('lib/growthEvents.ts');
  const log = [];
  global.window = {sessionStorage:{getItem:()=>null, removeItem:()=>{}}};
  window.location = new URL('https://fixture.invalid/analyze?utm_source=brief&utm_medium=email&utm_campaign=daily_levels&utm_content=unexpected');
  window.chartAnalytics = {capture: (...args)=>log.push(args),has_opted_in_capturing:()=>false};
  trackJourney('chart_open');
  assert.equal(log.length,0);
  window.chartAnalytics.has_opted_in_capturing=()=>true;
  trackJourney('chart_open');
  assert.deepEqual(log,[['cs_chart_open',{}]]);
  window.navigator = {doNotTrack:'1'};
  trackJourney('chart_open');
  assert.equal(log.length,1);
});

test('blocked or corrupted session storage never prevents signup', () => {
  const {rememberChart, consumeChart} = load('lib/atlasHandoff.ts');
  global.window = {sessionStorage:{getItem:()=>'malformed', removeItem:()=>{}}};
  assert.equal(consumeChart(), null);
  Object.defineProperty(window,'sessionStorage',{get(){ throw Error('storage blocked'); }, configurable:true});
  Object.defineProperty(window,'localStorage',{get(){ throw Error('storage blocked'); }, configurable:true});
  assert.doesNotThrow(()=>rememberChart({symbol:'NVDA', interval:'1y'}));
  assert.equal(consumeChart(), null);
});

test('signup, banner, modal and sign-in share one verification deadline per address', async t => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let now = 100_000;
  const timers = [];
  const storage = new Map();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', (fn, ms) => timers.push({fn, at: now + ms}));
  function advance(ms) {
    now += ms;
    act(() => {
      while (timers.some(timer => timer.at <= now)) {
        timers.splice(timers.findIndex(timer => timer.at <= now), 1)[0].fn();
      }
    });
  }
  const email = 'pending@example.test';
  const requests = [];
  let respond;
  global.window = {
    HTMLIFrameElement: class {},
    localStorage: {
      setItem: (k, v) => storage.set(k, v),
      getItem: k => storage.get(k) ?? null,
      removeItem: k => storage.delete(k),
    },
  };
  const resend = load('lib/verificationResend.ts', {
    zustand: require('zustand'),
    'react-native': { Platform: { OS: 'web' } },
    '@react-native-async-storage/async-storage': {},
    './atlasHandoff': {confirmationRedirect: () => ({emailRedirectTo: 'https://fixture.test/auth/callback'})},
    './supabase': {supabase: {auth: {resend: options => {
      requests.push(options);
      return new Promise(resolve => { respond = resolve; });
    }}}},
  });
  const displayed = {};
  function Control({name, address}) {
    displayed[name] = resend.useVerificationResend(address);
    return null;
  }
  const ownerDocument = window.document = {addEventListener() {}, defaultView: window};
  const root = createRoot({nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {}});
  t.after(() => act(() => root.unmount()));
  function render(...controls) {
    act(() => root.render(controls.map(name => React.createElement(Control, {
      key: name, name, address: name === 'other' ? 'different@example.test' : email,
    }))));
  }

  resend.verificationSent(' Pending@Example.test ');
  render('modal', 'banner', 'other');
  assert.equal(displayed.modal.resendCooldown, 60);
  assert.equal(displayed.banner.resendCooldown, 60);
  assert.equal(displayed.other.resendCooldown, 0);
  render('banner');
  advance(37_400); // Simulate delayed timers after a backgrounded tab.
  render('modal', 'banner', 'account');
  assert.equal(displayed.modal.resendCooldown, 23);
  assert.equal(displayed.account.resendCooldown, 23);
  advance(22_599);
  assert.equal(displayed.banner.resendCooldown, 1);
  assert.equal(await resend.resendVerification(email), false);
  assert.equal(requests.length, 0);
  advance(1);
  assert.equal(displayed.modal.resendCooldown, 0);

  let first;
  act(() => { first = resend.resendVerification(email); });
  // Flush the durable-deadline await so the lock and network request are visible.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  render('account', 'banner', 'modal');
  assert.ok(displayed.account.isResending);
  assert.equal(await resend.resendVerification(email.toUpperCase()), false);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], {type: 'signup', email,
    options: {emailRedirectTo: 'https://fixture.test/auth/callback'}});
  await act(async () => {
    respond({error: null});
    assert.equal(await first, true);
  });
  render('banner', 'modal', 'account');
  assert.equal(displayed.banner.resendCooldown, 60);
  assert.equal(displayed.modal.resendCooldown, 60);
  assert.equal(await resend.resendVerification(email), false);
  advance(60_000);
  render('account');
  assert.equal(displayed.account.resendCooldown, 0);

  await act(async () => {
    const failed = resend.resendVerification(email);
    await Promise.resolve();
    respond({error: new Error('Offline')});
    await assert.rejects(failed, /Offline/);
  });
  render('modal');
  assert.equal(displayed.modal.isResending, false);
  assert.equal(displayed.modal.resendCooldown, 0);
});

test('a masked repeat signup offers sign-in without starting verification', async t => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { HTMLIFrameElement: class {} };
  const ownerDocument = window.document = {addEventListener() {}, defaultView: window};
  const root = createRoot({nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {}});
  t.after(() => act(() => root.unmount()));
  const effects = [];
  const record = () => effects.push('unexpected side effect');
  const Account = load('app/(onboarding)/account.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      ...components('View Text ScrollView TouchableOpacity TextInput KeyboardAvoidingView'),
      Platform: {OS: 'web'}, StyleSheet: {create: styles => styles},
    },
    'react-native-safe-area-context': components('SafeAreaView'),
    'expo-router': {useRouter: () => ({replace: record})},
    'expo-web-browser': {maybeCompleteAuthSession() {}}, 'expo-auth-session': {},
    '../../components': components('Button ProgressIndicator GoogleLogo AppleLogo'),
    '../../store/onboardingStore': {useOnboardingStore: () => ({answers: {}})},
    '../../store/authStore': {useAuthStore: () => ({
      user: null, session: null, setUserPendingVerification: record,
      setPendingEmailVerification: record, setSession: record,
    })},
    '../../lib/apiConfig': {API_URL:'https://fixture.invalid'}, '../../lib/api': {},
    '../../theme': {colors,typography:{},spacing:{},borderRadius:{}},
    '../../lib/verificationResend': {useVerificationResend: () => ({}), verificationSent: record},
    '../../lib/atlasHandoff': {confirmationRedirect: () => undefined, sharePendingChart: record},
    '../../lib/growthEvents': {trackJourney: record},
    '../../lib/supabase': {supabase:{auth:{signUp:async () => ({
      data:{user:{id:'masked',identities:[]},session:null},error:null,
    })}}},
  }).default;
  t.mock.method(global, 'fetch', async () => ({ok:true,json:async()=>({exists:false})}));
  act(() => root.render(React.createElement(Account)));
  act(() => find('TextInput', p => p.placeholder === 'you@example.com').onChangeText('old@example.test'));
  await act(() => find('Button', p => p.title === 'Continue').onPress());
  find('Text', p => p.children === 'Already have an account? Sign in');
  for (const placeholder of ['Create a password (min 8 characters)', 'Re-enter your password']) {
    act(() => find('TextInput', p => p.placeholder === placeholder).onChangeText('fixture-only'));
  }
  await act(() => find('Button', p => p.title === 'Create Account').onPress());
  assert.equal(find('TextInput', p => p.placeholder === 'Enter your password').value, '');
  find('Text', p => String(p.children).includes('original method'));
  assert.deepEqual(effects, []);
});

test('pending verification persists across refresh without storing secrets', async () => {
  const shared = new Map();
  global.window = {
    localStorage: {
      setItem: (k, v) => shared.set(k, v),
      getItem: k => shared.get(k) ?? null,
      removeItem: k => shared.delete(k),
    },
  };
  const pending = load('lib/pendingVerification.ts', {
    'react-native': { Platform: { OS: 'web' } },
    '@react-native-async-storage/async-storage': {},
    '@supabase/supabase-js': {},
  });
  const saved = await pending.savePendingVerification(' Pending@Example.test ', 'user-1', 1_000);
  assert.deepEqual(saved, { email: 'pending@example.test', userId: 'user-1', at: 1_000 });
  const raw = JSON.parse(shared.get(pending.PENDING_VERIFICATION_KEY));
  assert.equal(raw.email, 'pending@example.test');
  assert.ok(!('token' in raw) && !('password' in raw) && !('code' in raw));
  assert.deepEqual(await pending.loadPendingVerification(1_000 + 60_000), saved);
  // Reopening must not extend the original pending timestamp.
  const ensured = await pending.ensurePendingVerification('pending@example.test', 'user-1', 1_000 + 90_000);
  assert.equal(ensured.at, 1_000);
  assert.equal(JSON.parse(shared.get(pending.PENDING_VERIFICATION_KEY)).at, 1_000);
  assert.equal(await pending.loadPendingVerification(1_000 + pending.PENDING_VERIFICATION_TTL_MS + 1), null);
  assert.equal(shared.has(pending.PENDING_VERIFICATION_KEY), false);
});

test('eight-digit OTP helpers stay gated and never accept partial codes', () => {
  const previous = process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP;
  delete process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP;
  const otp = load('lib/emailOtp.ts');
  assert.equal(otp.isEmailOtpUiEnabled(), false);
  assert.equal(otp.EMAIL_OTP_LENGTH, 8);
  assert.equal(otp.normalizeOtpInput('12ab34-56'), '123456');
  assert.equal(otp.isCompleteOtp('1234567'), false);
  assert.equal(otp.isCompleteOtp('12345678'), true);
  process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP = 'true';
  const enabled = load('lib/emailOtp.ts');
  assert.equal(enabled.isEmailOtpUiEnabled(), true);
  if (previous === undefined) delete process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP;
  else process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP = previous;
});

test('successful signup routes to verify-email and starts the shared resend cooldown', async t => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = {
    HTMLIFrameElement: class {},
    localStorage: { setItem() {}, getItem: () => null, removeItem() {} },
    sessionStorage: { setItem() {}, getItem: () => null, removeItem() {} },
  };
  const ownerDocument = window.document = { addEventListener() {}, defaultView: window };
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  t.after(() => act(() => root.unmount()));
  const routes = [];
  const effects = [];
  const Account = load('app/(onboarding)/account.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      ...components('View Text ScrollView TouchableOpacity TextInput KeyboardAvoidingView'),
      Platform: { OS: 'web' }, StyleSheet: { create: styles => styles }, Alert: { alert() {} },
    },
    'react-native-safe-area-context': components('SafeAreaView'),
    'expo-router': { useRouter: () => ({ replace: route => routes.push(route) }) },
    'expo-web-browser': { maybeCompleteAuthSession() {} }, 'expo-auth-session': {},
    '../../components': components('Button ProgressIndicator GoogleLogo AppleLogo'),
    '../../store/onboardingStore': { useOnboardingStore: () => ({ answers: {} }) },
    '../../store/authStore': { useAuthStore: () => ({
      user: null, session: null,
      setUserPendingVerification: () => effects.push('pending-user'),
      setPendingEmailVerification: () => effects.push('pending-flag'),
      setSession: () => effects.push('session'),
    }) },
    '../../lib/apiConfig': { API_URL: 'https://fixture.invalid' }, '../../lib/api': {},
    '../../theme': { colors, typography: {}, spacing: {}, borderRadius: {} },
    '../../lib/verificationResend': {
      useVerificationResend: () => ({}),
      verificationSent: () => effects.push('sent'),
    },
    '../../lib/atlasHandoff': {
      confirmationRedirect: () => ({ emailRedirectTo: 'https://fixture.invalid/auth/callback' }),
      sharePendingChart: () => effects.push('handoff'),
      onboardingFields: () => ({}),
    },
    '../../lib/growthEvents': { trackJourney: name => effects.push(name) },
    '../../lib/supabase': { supabase: { auth: { signUp: async () => ({
      data: {
        user: { id: 'new-user', email: 'new@example.test', email_confirmed_at: null, identities: [{ id: '1' }] },
        session: null,
      },
      error: null,
    }) } } },
  }).default;
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ exists: false }) }));
  act(() => root.render(React.createElement(Account)));
  act(() => find('TextInput', p => p.placeholder === 'you@example.com').onChangeText('new@example.test'));
  await act(() => find('Button', p => p.title === 'Continue').onPress());
  for (const placeholder of ['Create a password (min 8 characters)', 'Re-enter your password']) {
    act(() => find('TextInput', p => p.placeholder === placeholder).onChangeText('fixture-only'));
  }
  await act(() => find('Button', p => p.title === 'Create Account').onPress());
  assert.deepEqual(routes, ['/(onboarding)/verify-email']);
  assert.ok(effects.includes('pending-user'));
  assert.ok(effects.includes('sent'));
  assert.ok(effects.includes('verification_pending'));
  assert.ok(effects.includes('handoff'));
  assert.ok(!effects.includes('session'));
});

test('verify-email screen shows recovery guidance and hides OTP until enabled', async t => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = {
    HTMLIFrameElement: class {},
    localStorage: { setItem() {}, getItem: () => null, removeItem() {} },
    chartAnalytics: { has_opted_in_capturing: () => true, capture: (name, tags) => events.push({ name, tags }) },
  };
  events.length = 0;
  const ownerDocument = window.document = { addEventListener() {}, defaultView: window };
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  t.after(() => act(() => root.unmount()));
  delete process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP;
  const routes = [];
  const VerifyEmail = load('app/(onboarding)/verify-email.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      ...components('View Text ScrollView TouchableOpacity TextInput KeyboardAvoidingView ActivityIndicator'),
      Platform: { OS: 'web' }, StyleSheet: { create: styles => styles }, Alert: { alert() {} },
    },
    'react-native-safe-area-context': components('SafeAreaView'),
    'expo-router': { useRouter: () => ({ replace: route => routes.push(route), push: route => routes.push(route) }) },
    '@expo/vector-icons': components('Ionicons'),
    '../../components': components('Button'),
    '../../store/authStore': {
      useAuthStore: Object.assign(() => ({
        user: { id: 'u1', email: 'pending@example.test' },
        session: null,
        isEmailVerified: false,
        setUserPendingVerification() {},
        setSession() {},
        setPendingEmailVerification() {},
        checkEmailVerification: async () => false,
        refreshSession: async () => {},
      }), { setState() {} }),
    },
    '../../lib/verificationResend': {
      useVerificationResend: () => ({ resendCooldown: 45, isResending: false }),
      resendVerification: async () => true,
      hydrateResendCooldown: async () => 45,
    },
    '../../lib/growthEvents': load('lib/growthEvents.ts'),
    '../../lib/pendingVerification': {
      clearPendingVerification: async () => {},
      loadPendingVerification: async () => null,
      pendingUserStub: x => x,
      ensurePendingVerification: async () => null,
    },
    '../../lib/emailOtp': load('lib/emailOtp.ts'),
    '../../lib/supabase': { supabase: { auth: { verifyOtp: async () => { throw new Error('unused'); } } } },
    '../../theme': { colors, typography: {}, spacing: {}, borderRadius: {} },
  }).default;
  act(() => root.render(React.createElement(VerifyEmail)));
  find('SafeAreaView', p => p.testID === 'verify-email-screen');
  find('Text', p => String(p.children).includes('Spam'));
  find('Text', p => String(p.children).includes('Resend available in 45s'));
  find('TouchableOpacity', p => p.testID === 'verify-email-change-email');
  assert.equal([...mounted].some(x => x.props.testID === 'verify-email-otp'), false);
  assert.equal(events.some(e => e.name === 'cs_verification_screen_view'), true);
  assert.ok(!JSON.stringify(events).includes('pending@example.test'));
});

test('pending users may open forgot-password and auth callbacks are held on all platforms', () => {
  const gate = load('lib/authGateRoutes.ts');
  assert.equal(gate.isPendingOnboardingAllowed(['(onboarding)', 'forgot-password']), true);
  assert.equal(gate.isPendingOnboardingAllowed(['(onboarding)', 'verify-email']), true);
  assert.equal(gate.isPendingOnboardingAllowed(['(onboarding)', 'home']), false);
  assert.equal(gate.isAuthCallbackRoute(['auth', 'callback']), true);
  assert.equal(gate.shouldHoldAuthGateForCallback(['auth', 'callback']), true);
  assert.equal(gate.shouldHoldAuthGateForCallback(['(tabs)', 'analyze']), false);
});

test('callback errors distinguish OAuth cancel, recovery, network, and expired verification', () => {
  const { classifyCallbackError, classifyMissingSession } = load('lib/callbackErrors.ts');
  const cancelled = classifyCallbackError('access_denied', 'oauth');
  assert.equal(cancelled.kind, 'oauth_cancelled');
  assert.equal(cancelled.showVerificationRecovery, false);
  const recovery = classifyCallbackError('Token has expired or is invalid', 'recovery');
  assert.equal(recovery.kind, 'recovery_error');
  assert.equal(recovery.showVerificationRecovery, false);
  const network = classifyCallbackError('Failed to fetch', 'email_verification');
  assert.equal(network.kind, 'network');
  assert.equal(network.showVerificationRecovery, false);
  const expired = classifyMissingSession('email_verification');
  assert.equal(expired.kind, 'verification_expired');
  assert.equal(expired.showVerificationRecovery, true);
  const oauthMissing = classifyMissingSession('oauth');
  assert.equal(oauthMissing.kind, 'oauth_error');
});

test('resend cooldown survives refresh and does not restart at 60 seconds', async t => {
  let now = 500_000;
  const timers = [];
  const storage = new Map();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', (fn, ms) => {
    timers.push({ fn, at: now + ms });
    return timers.length;
  });
  global.window = {
    localStorage: {
      setItem: (k, v) => storage.set(k, v),
      getItem: k => storage.get(k) ?? null,
      removeItem: k => storage.delete(k),
    },
  };
  function loadResend() {
    return load('lib/verificationResend.ts', {
      zustand: require('zustand'),
      'react-native': { Platform: { OS: 'web' } },
      '@react-native-async-storage/async-storage': {},
      './atlasHandoff': { confirmationRedirect: () => ({ emailRedirectTo: 'https://fixture.test/auth/callback' }) },
      './supabase': { supabase: { auth: { resend: async () => ({ error: null }) } } },
    });
  }
  const first = loadResend();
  first.verificationSent('user@example.test', now);
  assert.ok(storage.has(first.RESEND_COOLDOWN_STORAGE_KEY), 'deadline must persist synchronously');
  now += 10_000;
  // Simulate a full page reload: new module instance, memory empty, storage intact.
  const second = loadResend();
  const remaining = await second.hydrateResendCooldown('user@example.test');
  assert.equal(remaining, 50);
  // hydrateResendCooldown restores in-memory state; a second send must still be blocked.
  assert.equal(await second.resendVerification('user@example.test'), false);
  assert.equal(JSON.parse(storage.get(second.RESEND_COOLDOWN_STORAGE_KEY))['user@example.test'], now + 50_000);
});
test('verification_success is emitted at most once per tab session', () => {
  const store = new Map();
  const log = [];
  global.window = {
    sessionStorage: {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k),
    },
    navigator: { doNotTrack: '0' },
    chartAnalytics: {
      has_opted_in_capturing: () => true,
      capture: (name, tags) => log.push({ name, tags }),
    },
  };
  const { trackVerificationSuccessOnce, clearVerificationSuccessOnce } = load('lib/growthEvents.ts');
  assert.equal(trackVerificationSuccessOnce(), true);
  assert.equal(trackVerificationSuccessOnce(), false);
  assert.equal(log.filter(e => e.name === 'cs_verification_success').length, 1);
  clearVerificationSuccessOnce();
  assert.equal(trackVerificationSuccessOnce(), true);
  assert.equal(log.filter(e => e.name === 'cs_verification_success').length, 2);
});

function mountVerifyEmail(t, overrides = {}) {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = {
    HTMLIFrameElement: class {},
    localStorage: { setItem() {}, getItem: () => null, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    chartAnalytics: { has_opted_in_capturing: () => false, capture() {} },
    ...(overrides.window || {}),
  };
  const ownerDocument = window.document = { addEventListener() {}, defaultView: window };
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  t.after(() => act(() => root.unmount()));
  process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP = 'true';
  t.after(() => { delete process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP; });
  const routes = [];
  const effects = [];
  const verifyCalls = [];
  const VerifyEmail = load('app/(onboarding)/verify-email.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      ...components('View Text ScrollView TouchableOpacity TextInput KeyboardAvoidingView ActivityIndicator'),
      Platform: { OS: 'web' }, StyleSheet: { create: styles => styles }, Alert: { alert() {} },
    },
    'react-native-safe-area-context': components('SafeAreaView'),
    'expo-router': {
      useRouter: () => ({
        replace: route => routes.push(['replace', route]),
        push: route => routes.push(['push', route]),
      }),
    },
    '@expo/vector-icons': components('Ionicons'),
    '../../components': components('Button'),
    '../../store/authStore': {
      useAuthStore: Object.assign(() => ({
        user: { id: 'u1', email: 'pending@example.test' },
        session: null,
        isEmailVerified: false,
        setUserPendingVerification() {},
        setSession: () => effects.push('session'),
        setPendingEmailVerification() {},
        checkEmailVerification: async () => false,
        refreshSession: async () => {},
      }), { setState() {} }),
    },
    '../../lib/verificationResend': {
      useVerificationResend: () => ({
        resendCooldown: overrides.resendCooldown ?? 0,
        isResending: false,
      }),
      resendVerification: overrides.resendVerification || (async () => {
        effects.push('resend');
        return true;
      }),
      hydrateResendCooldown: async () => overrides.resendCooldown ?? 0,
    },
    '../../lib/growthEvents': {
      trackJourney: name => effects.push(name),
      trackVerificationSuccessOnce: () => { effects.push('verification_success'); return true; },
    },
    '../../lib/pendingVerification': {
      clearPendingVerification: async () => { effects.push('cleared'); },
      loadPendingVerification: async () => null,
      pendingUserStub: x => x,
      ensurePendingVerification: async () => null,
    },
    '../../lib/emailOtp': load('lib/emailOtp.ts'),
    '../../lib/supabase': {
      supabase: {
        auth: {
          verifyOtp: async (args) => {
            verifyCalls.push(args);
            if (overrides.verifyOtp) return overrides.verifyOtp(args);
            return {
              data: { session: { access_token: 'fixture' } },
              error: null,
            };
          },
        },
      },
    },
    '../../theme': { colors, typography: {}, spacing: {}, borderRadius: {} },
  }).default;
  act(() => root.render(React.createElement(VerifyEmail)));
  return { routes, effects, verifyCalls };
}

test('verify-email OTP block appears only when the feature flag is enabled', async t => {
  const { effects } = mountVerifyEmail(t);
  find('View', p => p.testID === 'verify-email-otp');
  find('TextInput', p => p.testID === 'verify-email-otp-input');
  assert.ok(effects.includes('verification_screen_view'));
});

test('OTP paste with leading zeros submits and redirects on success', async t => {
  const { routes, effects, verifyCalls } = mountVerifyEmail(t);
  await act(async () => {
    const input = find('TextInput', p => p.testID === 'verify-email-otp-input');
    // Browsers enforce maxLength on raw text before React normalizes it.
    input.onChangeText('01 23-4567'.slice(0, input.maxLength));
  });
  await act(async () => {
    find('Button', p => p.title === 'Verify code').onPress();
  });
  assert.deepEqual(verifyCalls[0], {
    email: 'pending@example.test',
    token: '01234567',
    type: 'signup',
  });
  assert.ok(effects.includes('otp_submit'));
  assert.ok(effects.includes('session'));
  assert.ok(effects.includes('cleared'));
  assert.ok(effects.includes('verification_success'));
  assert.deepEqual(routes, [['replace', '/(tabs)/analyze']]);
});

test('incorrect OTP code shows recovery copy without redirecting', async t => {
  const { routes } = mountVerifyEmail(t, {
    verifyOtp: async () => ({ data: { session: null }, error: new Error('Invalid otp') }),
  });
  await act(async () => {
    find('TextInput', p => p.testID === 'verify-email-otp-input').onChangeText('12345678');
  });
  await act(async () => {
    find('Button', p => p.title === 'Verify code').onPress();
  });
  find('Text', p => String(p.children).includes('That code is incorrect'));
  assert.deepEqual(routes, []);
});

test('expired OTP code prompts resend without redirecting', async t => {
  const { routes } = mountVerifyEmail(t, {
    verifyOtp: async () => ({
      data: { session: null },
      error: new Error('Token has expired'),
    }),
  });
  await act(async () => {
    find('TextInput', p => p.testID === 'verify-email-otp-input').onChangeText('12345678');
  });
  await act(async () => {
    find('Button', p => p.title === 'Verify code').onPress();
  });
  find('Text', p => String(p.children).includes('This code expired'));
  assert.deepEqual(routes, []);
});

test('OTP resend respects cooldown and confirmation-link pathway stays available', async t => {
  let resent = 0;
  const { effects } = mountVerifyEmail(t, {
    resendCooldown: 0,
    resendVerification: async () => { resent += 1; return true; },
  });
  find('Button', p => p.testID === 'verify-email-ive-verified');
  find('TouchableOpacity', p => p.testID === 'verify-email-sign-in');
  await act(async () => {
    find('TouchableOpacity', p => p.testID === 'verify-email-resend').onPress();
  });
  assert.equal(resent, 1);
  assert.ok(effects.includes('verification_screen_view'));
});

test('OTP resend control is disabled while cooldown is active', async t => {
  mountVerifyEmail(t, { resendCooldown: 40 });
  find('Text', p => String(p.children).includes('Resend available in 40s'));
  const resend = find('TouchableOpacity', p => p.testID === 'verify-email-resend');
  assert.equal(resend.disabled || resend.accessibilityState?.disabled, true);
});

test('guest chart handoff survives OTP verification redirect to analyze', () => {
  global.window = {
    sessionStorage: {
      _d: new Map(),
      getItem(k) { return this._d.get(k) ?? null; },
      setItem(k, v) { this._d.set(k, v); },
      removeItem(k) { this._d.delete(k); },
    },
    localStorage: {
      _d: new Map(),
      getItem(k) { return this._d.get(k) ?? null; },
      setItem(k, v) { this._d.set(k, v); },
      removeItem(k) { this._d.delete(k); },
    },
    setTimeout() { return 0; },
  };
  const fresh = load('lib/atlasHandoff.ts');
  const now = Date.now();
  const analysis = {
    symbol: 'NVDA', timeframe: '3mo', analyzedAt: new Date(now).toISOString(),
    currentPrice: 100, supportLevels: [support], resistanceLevels: [],
  };
  const prediction = {
    symbol: 'NVDA', interval: '3mo', projectedPath: [], direction: 'neutral', expectedChangePct: 0,
  };
  fresh.rememberChart({ symbol: 'NVDA', interval: '3mo', analysis, prediction }, now);
  fresh.sharePendingChart('u1', now);
  const peeked = fresh.peekChart(now, 'u1');
  assert.equal(peeked.symbol, 'NVDA');
  // OTP success navigates to analyze; consume happens after session exists.
  const consumed = fresh.consumeChart(now, 'u1');
  assert.equal(consumed.symbol, 'NVDA');
  assert.equal(fresh.peekChart(now, 'u1'), null);
});

test('real callback screen handles expired link codes without assuming OAuth or a signup', async t => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const expired = 'error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
  const cases = [
    ['untyped hash with pending signup', '#' + expired, true, true, true, 0],
    ['untyped query on another device', '?' + expired, false, false, true, 0],
    ['known signup', '#type=signup&' + expired, true, true, false, 1],
    ['password reset', '?type=recovery&' + expired, true, false, true, 0],
    ['OAuth cancellation', '#error=access_denied&error_description=User+cancelled', true, false, false, 0],
  ];
  for (const [label, url, pending, resend, reset, count] of cases) {
    await t.test(label, async () => {
      const seen = [];
      global.window = { HTMLIFrameElement: class {}, location: { href: 'https://fixture.invalid/auth/callback' + url } };
      const ownerDocument = window.document = { addEventListener() {}, defaultView: window };
      const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
      try {
        const Screen = load('app/auth/callback.tsx', {
          react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
          'react-native': {
            ...components('View Text ScrollView ActivityIndicator'),
            Platform: { OS: 'web' }, StyleSheet: { create: styles => styles },
          },
          'react-native-safe-area-context': components('SafeAreaView'),
          'expo-router': { useRouter: () => router, useLocalSearchParams: () => ({}) },
          '../../lib/atlasHandoff': handoff,
          '../../components': components('Button'),
          '../../store/authStore': { useAuthStore: () => ({}) },
          '../../store/onboardingStore': { useOnboardingStore: () => ({answers:{}}) },
          '../../lib/growthEvents': { trackJourney: name => seen.push(name) },
          '../../lib/pendingVerification': {
            loadPendingVerification: async () => pending ? { email:'pending@example.test' } : null,
          },
          '../../lib/verificationResend': {
            useVerificationResend: () => ({ resendCooldown: 0, isResending: false }),
            hydrateResendCooldown: async () => 0,
          },
          '../../lib/callbackErrors': load('lib/callbackErrors.ts'),
          '../../lib/api': {}, '../../lib/supabase': {supabase:{}},
          '../../theme': { colors, typography: {}, spacing: {} },
        }).default;
        await act(async () => { root.render(React.createElement(Screen)); });
        const has = id => [...mounted].some(x => x.props.testID === id);
        const buttons = [...mounted].filter(x=>x.name==='Button').map(x=>x.props.title);
        assert.ok(buttons.includes('Sign In'));
        assert.equal(has('auth-callback-resend'), resend);
        assert.equal(has('auth-callback-forgot-password'), reset);
        assert.equal(seen.filter(name => name === 'verification_link_expired').length, count);
      } finally {
        act(() => root.unmount());
      }
    });
  }
});

test('email link tab gets the owned chart exactly once despite cross-tab sign-in', t => {
  const previous = global.window;
  t.after(() => { global.window = previous; });
  const storage = () => {
    const map = new Map();
    return {
      getItem: key => map.get(key) ?? null,
      setItem: (key,value) => map.set(key,value),
      removeItem: key => map.delete(key),
    };
  };
  global.window = { localStorage: storage(), sessionStorage: storage(), setTimeout() {} };
  const original = load('lib/atlasHandoff.ts');
  const callback = load('lib/atlasHandoff.ts');
  const now = Date.now();
  const stage = () => {
    original.rememberChart({symbol:'AAPL',interval:'3mo',analysis:null,prediction:null}, now);
    original.sharePendingChart('owner', now);
  };

  stage();
  callback.reserveCallbackChart(now);
  assert.equal(original.consumeChart(now+1,'owner'), null);
  assert.equal(callback.consumeChart(now+2,'another-user'), null);
  assert.equal(callback.consumeChart(now+3,'owner')?.symbol, 'AAPL');
  assert.equal(original.consumeChart(now+4,'owner'), null);

  // Auth failures release immediately, and a stale cleanup cannot cancel a newer callback.
  stage();
  const failed = callback.reserveCallbackChart(now);
  const newer = callback.reserveCallbackChart(now+1);
  failed();
  assert.equal(original.consumeChart(now+2,'owner'), null);
  newer();
  assert.equal(original.consumeChart(now+3,'owner')?.symbol, 'AAPL');

  // A closed tab cannot block future reads indefinitely or extend the chart lifetime.
  stage();
  callback.reserveCallbackChart(now);
  assert.equal(original.consumeChart(now+30_000,'owner')?.symbol, 'AAPL');
  stage();
  callback.reserveCallbackChart(now + 86_400_000 - 1000);
  assert.equal(callback.consumeChart(now + 86_400_000,'owner'), null);
});

test('a delayed timer cannot cancel a newer resend deadline in a different tab', async t => {
  const original = global.window;
  t.after(() => { global.window = original; });
  let now = 100_000;
  let sends = 0;
  const timers = [];
  const storage = new Map();
  global.window = { localStorage: {
    getItem: k => storage.get(k) ?? null,
    setItem: (k,v) => storage.set(k,v),
    removeItem: k => storage.delete(k),
  } };
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', fn => timers.push(fn));
  function tab() {
    return load('lib/verificationResend.ts', {
      zustand: require('zustand'),
      'react-native': { Platform: { OS: 'web' } },
      '@react-native-async-storage/async-storage': {},
      './atlasHandoff': { confirmationRedirect: () => ({}) },
      './supabase': { supabase: { auth: { resend: async () => { sends++; return { error: null }; } } } },
    });
  }
  const email = 'pending@example.test';
  tab().verificationSent(email);
  now += 61_000;
  assert.equal(await tab().resendVerification(email), true);
  now += 3_000;
  timers[0]();
  await Promise.resolve();
  assert.equal(await tab().hydrateResendCooldown(email), 57);
  assert.equal(await tab().resendVerification(email), false);
  assert.equal(sends, 1);
});

test('Enter and a verify tap submit once and block simultaneous resend', async t => {
  let finish;
  let sends = 0;
  const result = new Promise(resolve => { finish = resolve; });
  const { verifyCalls, effects } = mountVerifyEmail(t, {
    verifyOtp: () => result,
    resendVerification: async () => { sends++; return true; },
  });
  const input = () => find('TextInput', p => p.testID === 'verify-email-otp-input');
  act(() => input().onChangeText('00001234'));
  const enter = input().onSubmitEditing;
  const tap = find('Button', p => p.title === 'Verify code').onPress;
  const resend = find('TouchableOpacity', p => p.testID === 'verify-email-resend').onPress;
  await act(async () => { enter(); void tap(); await resend(); });
  assert.equal(verifyCalls.length, 1);
  assert.equal(effects.filter(x => x === 'otp_submit').length, 1);
  assert.equal(sends, 0);
  assert.equal(input().editable, false);
  await act(async () => { finish({ data: {}, error: new Error('Token has expired or is invalid') }); });
  assert.equal(input().editable, true);
  find('Text', p => String(p.children).includes('may be incorrect or expired'));
});

test('failed resend keeps a typed code and successful resend clears it', async t => {
  let attempts = 0;
  mountVerifyEmail(t, {
    resendVerification: async () => {
      if (!attempts++) throw new Error('Failed to fetch');
      return true;
    },
  });
  const input = () => find('TextInput', p => p.testID === 'verify-email-otp-input');
  const resend = () => find('TouchableOpacity', p => p.testID === 'verify-email-resend').onPress();
  act(() => input().onChangeText('00001234'));
  await act(async () => { await resend(); });
  assert.equal(input().value, '00001234');
  find('Text', p => String(p.children).includes('internet connection'));
  await act(async () => { await resend(); });
  assert.equal(input().value, '');
  assert.equal(find('Button', p => p.title === 'Verify code').disabled, true);
});

test('OTP feedback distinguishes rate limits and does not expose raw provider details', () => {
  const { verificationErrorMessage: message } = load('lib/emailOtp.ts');
  assert.match(message({status:429, message:'Invalid OTP'}, 'verify'), /Too many attempts/);
  assert.match(message(new Error('Network request failed'), 'verify'), /internet connection/);
  for (const action of ['verify','resend']) {
    assert.doesNotMatch(message(new Error('Internal 01234567 fixture@example.test'), action), /01234567|@|Internal/);
  }
});
