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
    posthog: { has_opted_in_capturing: () => true, capture: (name, tags) => events.push({name, tags}) },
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
    assert.equal(handoff.peekChart(JSON.parse(staged).saved + 20 * 60_000, fixture.user.id), null);
    assert.ok(!shared.has(key));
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
        assert.equal(delay, 15 * 60_000);
        callback = fn;
      };
      storage.set(key, staged);
      handoff.sharePendingChart(fixture.user.id, saved + 5 * 60_000);
      assert.ok(shared.has(key));
      Date.now = () => saved + 20 * 60_000;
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
    storage.set('cs:guest-chart:v1', JSON.stringify({...JSON.parse(staged), saved: Date.now() - 21 * 60_000}));
    fixture.isEmailVerified = true;
    fixture.session = {user: fixture.user};
    fixture.showEmailVerificationModal = false;
    open('', 'expired');
    assert.notEqual(find('StockChart').symbol, 'NVDA');
    assert.equal(find('StockChart').showPrediction, false);
    assert.deepEqual(find('StockChart').supportLevels, []);
    assert.ok(!storage.has('cs:guest-chart:v1'));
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
});

test('campaign capture requires consent, ignores untrusted parameters and respects opt-out', () => {
  const { trackJourney } = load('lib/growthEvents.ts');
  const log = [];
  global.window = {sessionStorage:{getItem:()=>null, removeItem:()=>{}}};
  window.location = new URL('https://fixture.invalid/analyze?utm_source=brief&utm_medium=email&utm_campaign=daily_levels&utm_content=unexpected');
  window.posthog = {capture: (...args)=>log.push(args),has_opted_in_capturing:()=>false};
  trackJourney('chart_open');
  assert.equal(log.length,0);
  window.posthog.has_opted_in_capturing=()=>true;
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
  const resend = load('lib/verificationResend.ts', {
    zustand: require('zustand'),
    'react-native': {Platform: {OS: 'web'}},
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
  global.window = {HTMLIFrameElement: class {}};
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
  assert.ok(displayed.account.isResending);
  assert.equal(await resend.resendVerification(email.toUpperCase()), false);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], {type: 'signup', email,
    options: {emailRedirectTo: 'https://fixture.test/auth/callback'}});
  await act(async () => {
    respond({error: null});
    assert.equal(await first, true);
  });
  assert.equal(displayed.banner.resendCooldown, 60);
  assert.equal(displayed.modal.resendCooldown, 60);
  assert.equal(await resend.resendVerification(email), false);
  advance(60_000);
  assert.equal(displayed.account.resendCooldown, 0);

  await act(async () => {
    const failed = resend.resendVerification(email);
    respond({error: new Error('Offline')});
    await assert.rejects(failed, /Offline/);
  });
  assert.equal(displayed.modal.isResending, false);
  assert.equal(displayed.modal.resendCooldown, 0);
  assert.equal(timers.length, 0);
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
