import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { barsForAnalysis } from '../lib/marketBars.js';
import { runPrediction } from '../lib/runPrediction.js';
import { runAtlasAnalysis } from '../lib/runAtlasAnalysis.js';
import {
  GUEST_COOKIE_NAME,
  GUEST_LIMIT_MESSAGE,
  consumeGuestQuota,
  guestKeyFromCookie,
  hashGuestIp,
  inspectGuestQuota,
  newGuestKey,
  recordGuestQuotaEvent,
  type GuestMatchKind,
} from '../lib/guestUsage.js';
import { clientMessageForError } from '../lib/openaiGuard.js';

const analyzeGuestRoute = new Hono();

function clientIp(c: { req: { header: (name: string) => string | undefined } }): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return c.req.header('x-real-ip') || 'unknown';
}

function attachGuestCookie(c: Context, guestKey: string): void {
  const secure = (() => {
    try {
      return new URL(c.req.url).protocol === 'https:';
    } catch {
      return false;
    }
  })();
  setCookie(c, GUEST_COOKIE_NAME, guestKey, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 400,
  });
}

function resolveGuestIdentity(c: Context): { guestKey: string; ipHash: string | null; ip: string } {
  const existing = guestKeyFromCookie(getCookie(c, GUEST_COOKIE_NAME));
  const guestKey = existing ?? newGuestKey();
  const ip = clientIp(c);
  return { guestKey, ipHash: hashGuestIp(ip), ip };
}

/** Telemetry must never change HTTP outcomes. */
function safeRecord(
  eventType: 'success' | 'quota_match' | 'blocked_analyze' | 'locked_cta',
  matchKind: GuestMatchKind | null = null
): void {
  void recordGuestQuotaEvent(eventType, matchKind);
}

analyzeGuestRoute.get('/', async (c) => {
  try {
    const identity = resolveGuestIdentity(c);
    attachGuestCookie(c, identity.guestKey);
    const { remaining } = await inspectGuestQuota({
      guestKey: identity.guestKey,
      ipHash: identity.ipHash,
    });
    // Status checks must not count as blocked attempts (avoids page-load double counts).
    return c.json({ success: true, remaining });
  } catch (error) {
    console.error('[Guest] Status error:', error);
    return c.json({ success: false, error: 'Unable to check guest quota' }, 500);
  }
});

/**
 * Aggregate-only locked CTA signal from the web client. No body / no PII.
 * Classifies cookie / IP / both so IP-only locks are visible without a blocked POST.
 */
analyzeGuestRoute.post('/locked-cta', async (c) => {
  try {
    const identity = resolveGuestIdentity(c);
    attachGuestCookie(c, identity.guestKey);
    let matchKind: GuestMatchKind = 'none';
    try {
      const inspected = await inspectGuestQuota({
        guestKey: identity.guestKey,
        ipHash: identity.ipHash,
      });
      matchKind = inspected.matchKind;
      // Only count a quota_match when the visitor is actually locked.
      if (inspected.remaining === 0 && matchKind !== 'none') {
        safeRecord('quota_match', matchKind);
      }
    } catch (err) {
      console.error('[Guest] locked-cta inspect error:', err);
    }
    safeRecord('locked_cta', matchKind === 'none' ? null : matchKind);
    return c.json({ success: true });
  } catch (error) {
    console.error('[Guest] locked-cta error:', error);
    // Never block signup navigation on telemetry failure.
    return c.json({ success: true });
  }
});

analyzeGuestRoute.post('/', async (c) => {
  try {
    const identity = resolveGuestIdentity(c);
    attachGuestCookie(c, identity.guestKey);

    const inspected = await inspectGuestQuota({
      guestKey: identity.guestKey,
      ipHash: identity.ipHash,
    });
    if (inspected.remaining === 0) {
      // Always 429 when locked — telemetry failures must not become 500.
      try {
        const matchKind = inspected.matchKind;
        safeRecord('blocked_analyze', matchKind === 'none' ? null : matchKind);
        if (matchKind !== 'none') safeRecord('quota_match', matchKind);
      } catch (err) {
        console.error('[Guest] blocked telemetry error:', err);
      }
      return c.json({ success: false, error: GUEST_LIMIT_MESSAGE, remaining: 0 }, 429);
    }

    const body = await c.req.json();
    // Bars are fetched here, never taken from the request (lib/marketBars.ts).
    const loaded = await barsForAnalysis(body, 'Guest');
    if (!loaded.ok) {
      return c.json({ success: false, error: loaded.error }, loaded.status);
    }
    const { symbol, interval, bars, freshness } = loaded;

    const predictionResult = await runPrediction({
      symbol,
      interval,
      data: bars,
    });
    if (!predictionResult.ok) {
      return c.json(
        { success: false, error: predictionResult.error },
        predictionResult.status
      );
    }

    const analysisResult = await runAtlasAnalysis({
      symbol,
      interval,
      data: bars,
      forecast: {
        direction: predictionResult.prediction.direction,
        confidence: predictionResult.prediction.confidence,
      },
      freshness,
    });
    if (!analysisResult.ok) {
      return c.json(
        { success: false, error: analysisResult.error },
        analysisResult.status
      );
    }

    const ipHash = identity.ipHash ?? hashGuestIp(`cookie:${identity.guestKey}`) ?? identity.guestKey;
    await consumeGuestQuota({
      guestKey: identity.guestKey,
      ipHash,
    });
    safeRecord('success');

    return c.json({
      success: true,
      remaining: 0,
      prediction: predictionResult.prediction,
      analysis: analysisResult.analysis,
    });
  } catch (error) {
    console.error('[Guest] Analyze error:', error);
    const mapped = clientMessageForError(error);
    return c.json({ success: false, error: mapped.message }, mapped.status);
  }
});

export default analyzeGuestRoute;
