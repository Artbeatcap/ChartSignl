// No SDK or network request on startup. A consented host can attach PostHog.
// Keep attribution at the campaign level. Never include URLs, user IDs or free text.
type EventName = 'chart_open' | 'guest_complete' | 'guest_error' | 'account_click'
  | 'verification_pending' | 'chart_restored' | 'session_return' | 'atlas_complete' | 'atlas_error';
type Sink = {
  has_opted_in_capturing?: () => boolean;
  capture: (name: string, props: Record<string, string>) => void;
};
const key = 'cs:campaign:v1';
const maxAge = 30 * 60_000;
const sourcePattern = /^(levels|instagram|tiktok|youtube|x|brief|landing)$/;
const mediumPattern = /^(organic|social|email|site)$/;
const campaignPattern = /^(levels_pilot|daily_levels|start_analysis)$/;
const contentPattern = /^(?:(?:nvda|aapl|qqq|spy|tsla)(?:_pivot_\d{4}-\d{2}-\d{2})?|nav|hero|free|pro|footer|tape|other)$/;
function valid(tags: Record<string, string>) {
  return sourcePattern.test(tags.source) && mediumPattern.test(tags.medium)
    && campaignPattern.test(tags.campaign) && contentPattern.test(tags.content);
}

export function clearCampaign() {
  try { window.sessionStorage.removeItem(key); } catch { /* storage is optional */ }
}

export function trackJourney(name: EventName) {
  if (typeof window === 'undefined') return;
  try {
    const sink = (window as Window & {posthog?: Sink}).posthog;
    if (!sink?.has_opted_in_capturing?.() || window.navigator?.doNotTrack === '1') {
      clearCampaign();
      return;
    }
    const now = Date.now();
    let tags: Record<string, string> = {};
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(key) || 'null');
      if (stored?.at <= now && stored.at > now - maxAge && valid(stored.tags)) {
        const { source, medium, campaign, content } = stored.tags;
        tags = {source, medium, campaign, content};
      }
    } catch { clearCampaign(); }
    if (!tags.source && name === 'chart_open') {
      const q = new URLSearchParams(window.location.search);
      const incoming = { source: q.get('utm_source') || '', medium: q.get('utm_medium') || '',
        campaign: q.get('utm_campaign') || '', content: q.get('utm_content') || '' };
      if (valid(incoming)) {
        tags = incoming;
        try { window.sessionStorage.setItem(key, JSON.stringify({at: now, tags})); } catch { /* tab only */ }
      }
    }
    sink.capture('cs_' + name, tags);
  } catch { /* Analytics must never interrupt analysis or sign-in. */ }
}
