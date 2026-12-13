export type Metric =
  | { ok: true; value: number; prior?: number }
  | { ok: false; error: string };

export interface UsageWindow {
  start: Date;
  end: Date;
  priorStart: Date;
  priorEnd: Date;
  /** ISO week of the Monday that opens the reported window, e.g. 2026-W50. */
  reportKey: string;
  /** Monday of the reported week, e.g. "Dec 7". */
  mondayLabel: string;
  timeZone: 'America/New_York';
}

export interface UserMetrics {
  totalAccounts: Metric;
  newSignups: Metric;
  activeUsers: Metric;
  returningUsers: Metric;
  proUsers: Metric;
}

export interface ActivityMetrics {
  analyses: Metric;
  analysesPerActiveUser: Metric;
  pushAndroid: Metric;
  pushIos: Metric;
  newsletterSubscribed: Metric;
  newsletterNew: Metric;
  newsletterUnsubscribedOrBounced: Metric;
}

export type ConversionRate =
  | { ok: true; numerator: number; denominator: number }
  | { ok: false; error: string };

export interface AuthMethodBreakdown {
  signups: { email: number; google: number; apple: number; other: number };
  confirmed: { email: number; google: number; apple: number; other: number };
}

export interface VerificationTimeBreakdown {
  under_5m: number;
  from_5m_to_20m: number;
  from_20m_to_24h: number;
  over_24h: number;
  unconfirmed: number;
}

export interface GuestQuotaMetrics {
  /** Coverage of block and click telemetry. Completed runs use the older usage ledger. */
  eventCoverage: 'before' | 'partial' | 'first_full_week' | 'full';
  successfulAnalyses: Metric;
  /** Quota reasons for blocked requests only. Never sum these with signup clicks. */
  matchCookieOnly: Metric;
  matchIpOnly: Metric;
  matchBoth: Metric;
  blockedAnalyzeRequests: Metric;
  lockedSignupCtaClicks: Metric;
  lockedCtaCookieOnly: Metric;
  lockedCtaIpOnly: Metric;
  lockedCtaBoth: Metric;
}

/** Eligible signup cohort for the reported Eastern week. Operational totals stay separate. */
export interface SignupConversionMetrics {
  signups: Metric;
  confirmed: Metric;
  savedAtlas: Metric;
  createdAlertAfterSave: Metric;
  confirmedOfSignups: ConversionRate;
  savedOfConfirmed: ConversionRate;
  alertOfSaved: ConversionRate;
  byAuthMethod: AuthMethodBreakdown;
  emailVerificationTiming: VerificationTimeBreakdown;
}

export interface PosthogMetrics {
  appOpens: Metric;
  appOpenUsers: Metric;
  pageviews: Metric;
  websiteVisitors: Metric;
}

export type AppAndWebsite =
  | { connected: false; note: string }
  | ({ connected: true } & PosthogMetrics);

export interface UsageReportData {
  users: UserMetrics;
  activity: ActivityMetrics;
  signupConversions: SignupConversionMetrics;
  guestQuota: GuestQuotaMetrics;
  appAndWebsite: AppAndWebsite;
}

export interface RenderedUsageReport {
  subject: string;
  html: string;
  text: string;
}

export const POSTHOG_NOT_CONNECTED =
  'PostHog not connected. App opens and website visits are not tracked yet.';
