import type { AIPrediction, ChartInterval, EnhancedAIAnalysis, OnboardingAnswers } from '@chartsignl/core';

type Snapshot = {
  symbol: string;
  interval: ChartInterval;
  analysis: EnhancedAIAnalysis | null;
  prediction: AIPrediction | null;
};

const key = 'cs:guest-chart:v1';
// Both the original analysis and the handoff must be under 24 hours old.
// Peeking, sharing and verifying never restart either clock.
const lifetime = 24 * 60 * 60_000;
const intervals = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y']);

type Store = 'sessionStorage' | 'localStorage';
const maxSize = 256_000;
const callbackKey = 'cs:guest-chart-callback:v1';
const callbackGraceMs = 30_000;
let activeCallback: string | undefined;

// A verified session is broadcast to the original signup tab before the link
// tab finishes navigating. Give the latter first use of this one snapshot.
// This marker stores only timing and a random tab ID. It never grants access.
export function reserveCallbackChart(now = Date.now()): () => void {
  const shared = readSnapshot('localStorage', now);
  if (!shared) return () => {};
  try {
    const marker = JSON.stringify({
      saved: shared.saved, until: now + callbackGraceMs, tab: Math.random().toString(36).slice(2),
    });
    window.localStorage.setItem(callbackKey, marker);
    activeCallback = marker;
    return () => {
      if (activeCallback === marker) activeCallback = undefined;
      try {
        if (window.localStorage.getItem(callbackKey) === marker) window.localStorage.removeItem(callbackKey);
      } catch { /* Best effort. A closed tab cannot hold the chart indefinitely. */ }
    };
  } catch { return () => {}; }
}

function reservedElsewhere(saved: number, now: number) {
  try {
    const raw = window.localStorage.getItem(callbackKey);
    if (!raw || raw === activeCallback) return false;
    const marker = JSON.parse(raw);
    return marker.saved === saved && Number.isFinite(marker.until) &&
      marker.until > now && marker.until <= now + callbackGraceMs;
  } catch { return false; }
}

function remove(store: Store) {
  try { window[store].removeItem(key); } catch { /* Storage unavailable. */ }
}

export function clearHandoff() {
  activeCallback = undefined;
  try { window.localStorage.removeItem(callbackKey); } catch { /* Storage unavailable. */ }
  remove('sessionStorage');
  remove('localStorage');
}

// Recheck the current timestamp before removing anything. A later signup may
// have replaced this key while the original tab was asleep.
function readSnapshot(store: Store, now: number, schedule = false) {
  try {
    const raw = window[store].getItem(key);
    if (!raw) return null;
    if (raw.length > maxSize) { remove(store); return null; }
    const { saved, owner, symbol, interval, analysis: a, prediction: p } = JSON.parse(raw);
    if (!Number.isFinite(saved) || saved > now || now - saved >= lifetime ||
        (store === 'localStorage' && (typeof owner !== 'string' || !owner)) ||
        typeof symbol !== 'string' || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) ||
        !intervals.has(interval)) {
      remove(store);
      return null;
    }
    if (schedule) {
      window.setTimeout?.(() => readSnapshot(store, Date.now()), lifetime - (now - saved));
    }
    // The chart and detail sheet read nested level fields on render.
    const validLevels = (levels: unknown) => Array.isArray(levels) && levels.every(level =>
      Number.isFinite(level?.price) && Number.isFinite(level?.factors?.historicalTouches?.count) &&
      Number.isFinite(level?.zone?.low) && Number.isFinite(level?.zone?.high) &&
      (Number.isFinite(level?.distanceATR) || Number.isFinite(level?.distancePercent)));
    const usable = a && p && a.symbol === symbol && p.symbol === symbol &&
      a.timeframe === interval && p.interval === interval &&
      validLevels(a.supportLevels) && validLevels(a.resistanceLevels) &&
      (!a.guide || Array.isArray(a.guide.whatToWatch)) &&
      Array.isArray(p.projectedPath) && typeof p.direction === 'string' &&
      Number.isFinite(p.expectedChangePct) && Number.isFinite(a.currentPrice) &&
      Number.isFinite(Date.parse(a.analyzedAt)) && now - Date.parse(a.analyzedAt) < lifetime &&
      Date.parse(a.analyzedAt) <= now + 60_000;
    const chart: Snapshot = { symbol, interval, analysis: usable ? a : null, prediction: usable ? p : null };
    return { saved, owner, chart };
  } catch { remove(store); return null; }
}

// Browsers can suspend timers or close all tabs. Also prune on next load.
if (typeof window !== 'undefined') {
  readSnapshot('localStorage', Date.now(), true);
  readSnapshot('sessionStorage', Date.now(), true);
}

// Until email signup succeeds the guest result belongs only to this tab.
export function rememberChart(chart: Snapshot, now = Date.now()) {
  try {
    remove('sessionStorage');
    const raw = JSON.stringify({ ...chart, saved: now });
    if (raw.length > maxSize) return;
    window.sessionStorage.setItem(key, raw);
    readSnapshot('sessionStorage', now, true);
  } catch { /* Storage failure must not block signup. */ }
}

// Only the pending account can resume a shared snapshot. Never write the email,
// password or tokens. Preserve the initial timestamp even on a delayed signup.
export function sharePendingChart(userId: string, now = Date.now()) {
  const entry = readSnapshot('sessionStorage', now);
  if (!userId || !entry) return;
  try {
    const raw = JSON.stringify({ ...entry.chart, saved: entry.saved, owner: userId });
    if (raw.length > maxSize) return;
    window.localStorage.setItem(key, raw);
    if (readSnapshot('localStorage', now, true)) remove('sessionStorage');
  } catch { /* Keep same-tab restore if shared storage is blocked. */ }
}

export function peekChart(now = Date.now(), userId?: string): Snapshot | null {
  const shared = readSnapshot('localStorage', now);
  if (shared && shared.owner === userId) return shared.chart;
  return readSnapshot('sessionStorage', now)?.chart ?? null;
}

export function consumeChart(now = Date.now(), userId?: string): Snapshot | null {
  const shared = readSnapshot('localStorage', now);
  if (shared && shared.owner === userId && reservedElsewhere(shared.saved, now)) return null;
  const chart = shared && shared.owner === userId
    ? shared.chart : readSnapshot('sessionStorage', now)?.chart ?? null;
  if (chart) clearHandoff();
  return chart;
}

// The profile API only accepts snake_case. Empty answers must not erase old preferences.
export function onboardingFields(answers: OnboardingAnswers) {
  return {
    ...(answers.tradingStyle && { trading_style: answers.tradingStyle }),
    ...(answers.experienceLevel && { experience_level: answers.experienceLevel }),
    ...(answers.stressReducer && { stress_reducer: answers.stressReducer }),
    ...(answers.tradingStyle && answers.experienceLevel && { onboarding_completed: true }),
  };
}

/** Redirect after email confirmation link. Web uses origin; native uses deep link. */
export function confirmationRedirect() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return { emailRedirectTo: window.location.origin + '/auth/callback' };
  }
  return { emailRedirectTo: 'chartsignl://auth/callback' };
}
