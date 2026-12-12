import type { AIPrediction, ChartInterval, EnhancedAIAnalysis, OnboardingAnswers } from '@chartsignl/core';

type Snapshot = {
  symbol: string;
  interval: ChartInterval;
  analysis: EnhancedAIAnalysis | null;
  prediction: AIPrediction | null;
};

const key = 'cs:guest-chart:v1';
const lifetime = 20 * 60_000;
const intervals = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y']);

export function clearHandoff() {
  try { window.sessionStorage.removeItem(key); } catch { /* Private browsing or native. */ }
}

// Only called on an explicit guest account CTA. Never persist a signed-in history
// row, credentials, chart bars or profile data. Never submit a snapshot to the API.
export function rememberChart(chart: Snapshot, now = Date.now()) {
  try {
    clearHandoff();
    const raw = JSON.stringify({ ...chart, saved: now });
    if (raw.length <= 256_000) window.sessionStorage.setItem(key, raw);
  } catch { /* A blocked or full browser store must not block signup. */ }
}

export function resumeChart(now = Date.now()): Snapshot | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    clearHandoff();
    if (raw.length > 256_000) return null;
    const { saved, symbol, interval, analysis: a, prediction: p } = JSON.parse(raw);
    if (!Number.isFinite(saved) || saved > now || now - saved >= lifetime ||
        typeof symbol !== 'string' || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) ||
        !intervals.has(interval)) return null;
    const usable = a && p && a.symbol === symbol && p.symbol === symbol &&
      a.timeframe === interval && p.interval === interval &&
      Array.isArray(a.supportLevels) && Array.isArray(a.resistanceLevels) &&
      (!a.guide || Array.isArray(a.guide.whatToWatch)) &&
      Array.isArray(p.projectedPath) && typeof p.direction === 'string' &&
      Number.isFinite(p.expectedChangePct) && Number.isFinite(a.currentPrice) &&
      Number.isFinite(Date.parse(a.analyzedAt)) && now - Date.parse(a.analyzedAt) < lifetime &&
      Date.parse(a.analyzedAt) <= now + 60_000;
    return { symbol, interval, analysis: usable ? a : null, prediction: usable ? p : null };
  } catch { return null; }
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

export function confirmationRedirect() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return { emailRedirectTo: window.location.origin + '/auth/callback' };
  }
  return undefined;
}
