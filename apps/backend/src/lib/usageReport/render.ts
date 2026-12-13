import { formatConversionRate } from './conversions.js';
import {
  POSTHOG_NOT_CONNECTED,
  type ConversionRate,
  type Metric,
  type RenderedUsageReport,
  type UsageReportData,
  type UsageWindow,
} from './types.js';

const PAGE = '#FAFAF9';
const INK = '#1C1917';
const MUTED = '#78716C';
const BORDER = '#E7E5E4';
const SURFACE = '#FFFFFF';
const DANGER = '#EF4444';
const DANGER_BG = '#FEF2F2';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export interface LabeledMetric {
  label: string;
  metric: Metric;
  decimals?: number;
}

export interface LabeledRate {
  label: string;
  rate: ConversionRate;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatNumber(value: number, decimals: number): string {
  if (decimals === 0) return String(Math.round(value));
  return value.toFixed(decimals).replace(/\.?0+$/, '');
}

function formatChange(value: number, prior: number, decimals: number): string {
  if (prior === 0 && value > 0) return '(new)';
  // Percentages on small bases swing wildly. Both sides have to be at least 20.
  if (value < 20 || prior < 20) {
    const delta = decimals === 0 ? Math.round(value - prior) : Number((value - prior).toFixed(decimals));
    const shown = formatNumber(delta, decimals);
    const sign = delta > 0 ? '+' : '';
    return `(${sign}${shown})`;
  }
  const pct = Math.round(((value - prior) / prior) * 100);
  if (pct === 0) return '(0%)';
  const sign = pct > 0 ? '+' : '';
  return `(${sign}${pct}%)`;
}

/** A failed metric is the word unavailable plus the error. It is never rendered as 0. */
export function formatMetric(metric: Metric, decimals = 0): string {
  if (!metric.ok) return `unavailable — ${metric.error}`;
  const shown = formatNumber(metric.value, decimals);
  if (metric.prior === undefined) return shown;
  return `${shown} ${formatChange(metric.value, metric.prior, decimals)}`;
}

export function labeledConversionRates(data: UsageReportData): LabeledRate[] {
  return [
    { label: 'Confirmed of signups', rate: data.signupConversions.confirmedOfSignups },
    { label: 'Saved analysis of confirmed', rate: data.signupConversions.savedOfConfirmed },
    { label: 'Alert after save of saved', rate: data.signupConversions.alertOfSaved },
  ];
}

function guestMetricRows(guest: UsageReportData['guestQuota']): LabeledMetric[] {
  const runs = { label: 'Successful guest analyses', metric: guest.successfulAnalyses };
  if (guest.eventCoverage === 'before') return [runs];
  return [
    runs,
    { label: 'Blocked analysis requests', metric: guest.blockedAnalyzeRequests },
    { label: 'Blocked by cookie only', metric: guest.matchCookieOnly },
    { label: 'Blocked by IP only', metric: guest.matchIpOnly },
    { label: 'Blocked by both', metric: guest.matchBoth },
    { label: 'Signup clicks while locked', metric: guest.lockedSignupCtaClicks },
    { label: 'Clicks after cookie-only lock', metric: guest.lockedCtaCookieOnly },
    { label: 'Clicks after IP-only lock', metric: guest.lockedCtaIpOnly },
    { label: 'Clicks after both matched', metric: guest.lockedCtaBoth },
  ];
}

function guestCoverageNote(coverage: UsageReportData['guestQuota']['eventCoverage']): string {
  if (coverage === 'before') return 'Tracking for blocked requests and signup clicks had not started this week.';
  const actions = 'One visitor can make multiple requests and clicks. These counts can overlap.';
  if (coverage === 'partial') {
    return 'Successful analyses cover the full week. Block and click tracking started Dec 13 at 1:07 a.m. ET. ' + actions;
  }
  if (coverage === 'first_full_week') {
    return 'Last week had partial tracking, so blocks and clicks have no weekly comparison. ' + actions;
  }
  return actions;
}

export function labeledMetrics(data: UsageReportData): LabeledMetric[] {
  // When cohort collection fails, auth/timing breakdowns must show unavailable — not 0.
  const authOr = (value: number): Metric =>
    data.signupConversions.signups.ok
      ? { ok: true, value }
      : { ok: false, error: data.signupConversions.signups.error };

  const rows: LabeledMetric[] = [
    { label: 'Total accounts', metric: data.users.totalAccounts },
    { label: 'New signups', metric: data.users.newSignups },
    { label: 'Active users', metric: data.users.activeUsers },
    { label: 'Returning users', metric: data.users.returningUsers },
    { label: 'Pro users', metric: data.users.proUsers },
    { label: 'Eligible signups', metric: data.signupConversions.signups },
    { label: 'Confirmed by week end', metric: data.signupConversions.confirmed },
    { label: 'Saved analysis after confirm', metric: data.signupConversions.savedAtlas },
    { label: 'Alert after saved analysis', metric: data.signupConversions.createdAlertAfterSave },
    {
      label: 'Email signups',
      metric: authOr(data.signupConversions.byAuthMethod.signups.email),
    },
    {
      label: 'Email confirmed',
      metric: authOr(data.signupConversions.byAuthMethod.confirmed.email),
    },
    {
      label: 'Google signups',
      metric: authOr(data.signupConversions.byAuthMethod.signups.google),
    },
    {
      label: 'Google confirmed',
      metric: authOr(data.signupConversions.byAuthMethod.confirmed.google),
    },
    {
      label: 'Apple signups',
      metric: authOr(data.signupConversions.byAuthMethod.signups.apple),
    },
    {
      label: 'Apple confirmed',
      metric: authOr(data.signupConversions.byAuthMethod.confirmed.apple),
    },
    {
      label: 'Other signups',
      metric: authOr(data.signupConversions.byAuthMethod.signups.other),
    },
    {
      label: 'Other confirmed',
      metric: authOr(data.signupConversions.byAuthMethod.confirmed.other),
    },
    {
      label: 'Email verify under 5m',
      metric: authOr(data.signupConversions.emailVerificationTiming.under_5m),
    },
    {
      label: 'Email verify 5–20m',
      metric: authOr(data.signupConversions.emailVerificationTiming.from_5m_to_20m),
    },
    {
      label: 'Email verify 20m–24h',
      metric: authOr(data.signupConversions.emailVerificationTiming.from_20m_to_24h),
    },
    {
      label: 'Email verify over 24h',
      metric: authOr(data.signupConversions.emailVerificationTiming.over_24h),
    },
    {
      label: 'Email unconfirmed',
      metric: authOr(data.signupConversions.emailVerificationTiming.unconfirmed),
    },
    ...guestMetricRows(data.guestQuota),
    { label: 'Analyses', metric: data.activity.analyses },
    { label: 'Analyses per active user', metric: data.activity.analysesPerActiveUser, decimals: 2 },
    { label: 'Active push tokens, Android', metric: data.activity.pushAndroid },
    { label: 'Active push tokens, iOS', metric: data.activity.pushIos },
    { label: 'Newsletter subscribed', metric: data.activity.newsletterSubscribed },
    { label: 'Newsletter new', metric: data.activity.newsletterNew },
    { label: 'Newsletter unsubscribed or bounced', metric: data.activity.newsletterUnsubscribedOrBounced },
  ];
  if (data.appAndWebsite.connected) {
    rows.push(
      { label: 'App opens', metric: data.appAndWebsite.appOpens },
      { label: 'App open users', metric: data.appAndWebsite.appOpenUsers },
      { label: 'Website pageviews', metric: data.appAndWebsite.pageviews },
      { label: 'Website visitors', metric: data.appAndWebsite.websiteVisitors }
    );
  }
  return rows;
}

export function failedMetricNames(data: UsageReportData): string[] {
  const countFails = labeledMetrics(data)
    .filter((row) => !row.metric.ok)
    .map((row) => row.label);
  const rateFails = labeledConversionRates(data)
    .filter((row) => !row.rate.ok)
    .map((row) => row.label);
  return [...countFails, ...rateFails];
}

function valueCell(metric: Metric, decimals = 0): string {
  const text = formatMetric(metric, decimals);
  if (!metric.ok) {
    return `<span style="color:${DANGER};font-weight:700;">${escapeHtml(text)}</span>`;
  }
  return `<span style="color:${INK};font-weight:700;">${escapeHtml(text)}</span>`;
}

function rateCell(rate: ConversionRate): string {
  const text = formatConversionRate(rate);
  if (!rate.ok) {
    return `<span style="color:${DANGER};font-weight:700;">${escapeHtml(text)}</span>`;
  }
  return `<span style="color:${INK};font-weight:700;">${escapeHtml(text)}</span>`;
}

function sectionTable(title: string, rows: LabeledMetric[]): string {
  const body = rows
    .map(
      (row) => `<tr>
        <td style="padding:8px 12px;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;color:${MUTED};">${escapeHtml(row.label)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;text-align:right;">${valueCell(row.metric, row.decimals ?? 0)}</td>
      </tr>`
    )
    .join('');
  return `<tr><td style="padding:22px 28px 0 28px;">
    <div style="font-family:${FONT};font-size:12px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;color:${MUTED};padding-bottom:8px;">${escapeHtml(title)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${BORDER};border-radius:8px;background:${SURFACE};">${body}</table>
  </td></tr>`;
}

function mixedSectionTable(
  title: string,
  countRows: LabeledMetric[],
  rateRows: LabeledRate[]
): string {
  const countBody = countRows
    .map(
      (row) => `<tr>
        <td style="padding:8px 12px;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;color:${MUTED};">${escapeHtml(row.label)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;text-align:right;">${valueCell(row.metric, row.decimals ?? 0)}</td>
      </tr>`
    )
    .join('');
  const rateBody = rateRows
    .map(
      (row) => `<tr>
        <td style="padding:8px 12px;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;color:${MUTED};">${escapeHtml(row.label)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;text-align:right;">${rateCell(row.rate)}</td>
      </tr>`
    )
    .join('');
  return `<tr><td style="padding:22px 28px 0 28px;">
    <div style="font-family:${FONT};font-size:12px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;color:${MUTED};padding-bottom:8px;">${escapeHtml(title)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${BORDER};border-radius:8px;background:${SURFACE};">${countBody}${rateBody}</table>
  </td></tr>`;
}

function problemsBox(rows: LabeledMetric[], rates: LabeledRate[]): string {
  const failedCounts = rows.filter((row) => !row.metric.ok);
  const failedRates = rates.filter((row) => !row.rate.ok);
  if (failedCounts.length === 0 && failedRates.length === 0) return '';
  const items = [
    ...failedCounts.map((row) => {
      const detail = row.metric.ok ? '' : row.metric.error;
      return `<li style="margin:0 0 6px 0;">${escapeHtml(row.label)}: ${escapeHtml(detail)}</li>`;
    }),
    ...failedRates.map((row) => {
      const detail = row.rate.ok ? '' : row.rate.error;
      return `<li style="margin:0 0 6px 0;">${escapeHtml(row.label)}: ${escapeHtml(detail)}</li>`;
    }),
  ].join('');
  return `<tr><td style="padding:20px 28px 0 28px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${DANGER_BG};border:1px solid ${DANGER};border-radius:8px;">
      <tr><td style="padding:14px 16px;font-family:${FONT};font-size:14px;color:${INK};">
        <div style="font-weight:800;color:${DANGER};padding-bottom:6px;">Data problems</div>
        <ul style="margin:0;padding-left:18px;">${items}</ul>
      </td></tr>
    </table>
  </td></tr>`;
}

export function renderUsageReport(data: UsageReportData, window: UsageWindow): RenderedUsageReport {
  const rows = labeledMetrics(data);
  const rates = labeledConversionRates(data);
  const subject = `ChartSignl weekly usage — week of ${window.mondayLabel}`;
  const active = formatMetric(data.users.activeUsers);
  const analyses = formatMetric(data.activity.analyses);
  const headline = `Active users ${active}. Analyses ${analyses}.`;
  const headlineHtml = `Active users ${valueCell(data.users.activeUsers)}. Analyses ${valueCell(data.activity.analyses)}.`;
  const appNote = data.appAndWebsite.connected
    ? ''
    : data.appAndWebsite.note || POSTHOG_NOT_CONNECTED;

  const userRows = rows.filter((row) =>
    ['Total accounts', 'New signups', 'Active users', 'Returning users', 'Pro users'].includes(row.label)
  );
  const conversionRows = rows.filter((row) =>
    [
      'Eligible signups',
      'Confirmed by week end',
      'Saved analysis after confirm',
      'Alert after saved analysis',
      'Email signups',
      'Email confirmed',
      'Google signups',
      'Google confirmed',
      'Apple signups',
      'Apple confirmed',
      'Other signups',
      'Other confirmed',
      'Email verify under 5m',
      'Email verify 5–20m',
      'Email verify 20m–24h',
      'Email verify over 24h',
      'Email unconfirmed',
    ].includes(row.label)
  );
  const guestRows = guestMetricRows(data.guestQuota);
  const guestNote = guestCoverageNote(data.guestQuota.eventCoverage);
  const activityRows = rows.filter((row) =>
    [
      'Analyses',
      'Analyses per active user',
      'Active push tokens, Android',
      'Active push tokens, iOS',
      'Newsletter subscribed',
      'Newsletter new',
      'Newsletter unsubscribed or bounced',
    ].includes(row.label)
  );
  const appRows = data.appAndWebsite.connected
    ? rows.filter((row) =>
        ['App opens', 'App open users', 'Website pageviews', 'Website visitors'].includes(row.label)
      )
    : [];

  const appSection = data.appAndWebsite.connected
    ? sectionTable('App and website', appRows)
    : `<tr><td style="padding:22px 28px 0 28px;">
        <div style="font-family:${FONT};font-size:12px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;color:${MUTED};padding-bottom:8px;">App and website</div>
        <div style="font-family:${FONT};font-size:14px;line-height:1.5;color:${INK};">${escapeHtml(appNote)}</div>
      </td></tr>`;

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:${PAGE};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE};">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:${SURFACE};border:1px solid ${BORDER};border-radius:12px;">
        <tr><td style="padding:28px 28px 0 28px;font-family:${FONT};">
          <div style="font-size:12px;letter-spacing:0.16em;text-transform:uppercase;font-weight:700;color:${MUTED};">ChartSignl</div>
          <div style="font-size:22px;line-height:1.3;font-weight:800;color:${INK};padding-top:6px;">Weekly usage</div>
          <div style="font-size:14px;color:${MUTED};padding-top:4px;">Week of ${escapeHtml(window.mondayLabel)} · ${escapeHtml(window.reportKey)}</div>
        </td></tr>
        ${problemsBox(rows, rates)}
        <tr><td style="padding:18px 28px 0 28px;font-family:${FONT};font-size:16px;line-height:1.5;color:${INK};">${headlineHtml}</td></tr>
        ${sectionTable('Users', userRows)}
        ${mixedSectionTable('Signup conversions', conversionRows, rates)}
        ${sectionTable('Guest quota', guestRows)}
        <tr><td style="padding:8px 28px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};">${escapeHtml(guestNote)}</td></tr>
        ${sectionTable('Activity', activityRows)}
        ${appSection}
        <tr><td style="padding:18px 28px 28px 28px;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED};">
          Counts use America/New_York. New signups and the conversion funnel exclude internal, test, and configured identities. Active means at least one chart analysis in the week. Saved analysis is a new authenticated save after confirmation, not a restored guest chart. Pro is the current profiles.is_pro flag. Push tokens are active devices right now. Website attribution still depends on a consented analytics host.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const failedCounts = rows.filter((row) => !row.metric.ok);
  const failedRates = rates.filter((row) => !row.rate.ok);
  const textLines = [
    subject,
    '',
    headline,
    '',
  ];
  if (failedCounts.length > 0 || failedRates.length > 0) {
    textLines.push('Data problems');
    for (const row of failedCounts) {
      const detail = row.metric.ok ? '' : row.metric.error;
      textLines.push(`- ${row.label}: ${detail}`);
    }
    for (const row of failedRates) {
      const detail = row.rate.ok ? '' : row.rate.error;
      textLines.push(`- ${row.label}: ${detail}`);
    }
    textLines.push('');
  }
  const writeSection = (title: string, sectionRows: LabeledMetric[]) => {
    textLines.push(title);
    for (const row of sectionRows) {
      textLines.push(`${row.label}: ${formatMetric(row.metric, row.decimals ?? 0)}`);
    }
    textLines.push('');
  };
  writeSection('Users', userRows);
  textLines.push('Signup conversions');
  for (const row of conversionRows) {
    textLines.push(`${row.label}: ${formatMetric(row.metric, row.decimals ?? 0)}`);
  }
  for (const row of rates) {
    textLines.push(`${row.label}: ${formatConversionRate(row.rate)}`);
  }
  textLines.push('');
  writeSection('Guest quota', guestRows);
  textLines.push(guestNote, '');
  writeSection('Activity', activityRows);
  textLines.push('App and website');
  if (data.appAndWebsite.connected) {
    for (const row of appRows) {
      textLines.push(`${row.label}: ${formatMetric(row.metric, row.decimals ?? 0)}`);
    }
  } else {
    textLines.push(appNote);
  }
  textLines.push('');

  return { subject, html, text: textLines.join('\n') };
}
