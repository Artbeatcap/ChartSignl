import { collectUsageReport } from './collect.js';
import { failedMetricNames, labeledMetrics, renderUsageReport } from './render.js';
import { sendUsageReportAdminAlert, sendUsageReportEmail, usageReportRecipient } from './sendEmail.js';
import { supabaseUsageReportStore, type UsageReportStore } from './store.js';
import type { UsageReportData, UsageWindow } from './types.js';
import { usageWindow } from './window.js';
import { supabaseAdmin } from '../supabase.js';

export interface UsageRunBody {
  success: boolean;
  reportKey?: string;
  failedMetrics: string[];
  skipped?: 'already_sent';
  messageId?: string;
  error?: string;
  subject?: string;
  html?: string;
  text?: string;
  metrics?: UsageReportData;
}

export interface UsageRunResult {
  httpStatus: 200 | 500 | 502;
  body: UsageRunBody;
}

export interface UsageReportDeps {
  now: () => Date;
  collect: (window: UsageWindow) => Promise<UsageReportData>;
  send: (input: { to: string; subject: string; html: string; text: string }) => Promise<
    | { ok: true; statusCode: 202; messageId?: string }
    | { ok: false; statusCode?: number; error: string }
  >;
  alert: (subject: string, text: string) => Promise<void>;
  store: UsageReportStore;
  recipient: () => string | null;
}

export function productionUsageReportDeps(): UsageReportDeps {
  return {
    now: () => new Date(),
    collect: (window) => collectUsageReport(supabaseAdmin, window),
    send: sendUsageReportEmail,
    alert: sendUsageReportAdminAlert,
    store: supabaseUsageReportStore,
    recipient: usageReportRecipient,
  };
}

function logRun(reportKey: string | undefined, status: string, failedMetrics: string[], started: number): void {
  console.log(
    JSON.stringify({
      event: 'usage_report',
      reportKey: reportKey ?? null,
      status,
      failedMetrics,
      ms: Date.now() - started,
    })
  );
}

export async function runUsageReport(
  options: { force?: boolean; dryRun?: boolean },
  deps: UsageReportDeps
): Promise<UsageRunResult> {
  const started = Date.now();
  let reportKey: string | undefined;
  let ownsClaim = false;
  let status = 'failed';
  let failedMetrics: string[] = [];

  try {
    const window = usageWindow(deps.now());
    reportKey = window.reportKey;
    if (!options.dryRun) {
      const claim = await deps.store.claim(reportKey);
      if (claim === 'exists' && !options.force) {
        status = 'skipped';
        return {
          httpStatus: 200,
          body: { success: true, skipped: 'already_sent', reportKey, failedMetrics },
        };
      }
      if (claim === 'exists') {
        await deps.store.update(reportKey, {
          status: 'building',
          error: null,
          sendgridMessageId: null,
          sentAt: null,
        });
      }
      ownsClaim = true;
    }

    const metrics = await deps.collect(window);
    failedMetrics = failedMetricNames(metrics);
    const rendered = renderUsageReport(metrics, window);

    if (options.dryRun) {
      status = 'dry_run';
      return {
        httpStatus: 200,
        body: {
          success: true,
          reportKey,
          failedMetrics,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          metrics,
        },
      };
    }

    const storedMetrics = {
      window: {
        start: window.start.toISOString(),
        end: window.end.toISOString(),
        priorStart: window.priorStart.toISOString(),
        priorEnd: window.priorEnd.toISOString(),
        reportKey: window.reportKey,
        mondayLabel: window.mondayLabel,
        timeZone: window.timeZone,
      },
      failedMetrics,
      metrics,
    };
    await deps.store.update(reportKey, { status: 'building', metrics: storedMetrics, error: null });

    const to = deps.recipient();
    if (!to) {
      const error = 'USAGE_REPORT_EMAIL and ADMIN_ALERT_EMAIL are unset';
      await deps.store.update(reportKey, { status: 'failed', metrics: storedMetrics, error: { message: error } });
      return { httpStatus: 502, body: { success: false, reportKey, failedMetrics, error } };
    }

    const sent = await deps.send({ to, ...rendered });
    if (!sent.ok) {
      await deps.store.update(reportKey, {
        status: 'failed',
        metrics: storedMetrics,
        error: { message: sent.error },
      });
      return { httpStatus: 502, body: { success: false, reportKey, failedMetrics, error: sent.error } };
    }

    await deps.store.update(reportKey, {
      status: 'sent',
      metrics: storedMetrics,
      error: null,
      sendgridMessageId: sent.messageId ?? null,
      sentAt: new Date().toISOString(),
    });

    if (failedMetrics.length > 0) {
      const lines = failedMetrics.map((name) => {
        const row = labeledMetrics(metrics).find((item) => item.label === name);
        const detail = row && !row.metric.ok ? row.metric.error : 'unavailable';
        return `${name}: ${detail}`;
      });
      try {
        await deps.alert(
          `ChartSignl weekly usage data problems — ${reportKey}`,
          lines.join('\n')
        );
      } catch (err) {
        console.error(
          `[usage_report] admin alert failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    status = 'sent';
    return {
      httpStatus: 200,
      body: {
        success: true,
        reportKey,
        failedMetrics,
        messageId: sent.messageId,
      },
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (reportKey && ownsClaim) {
      try {
        await deps.store.update(reportKey, { status: 'failed', error: { message: error } });
      } catch (updateErr) {
        console.error(
          `[usage_report] could not mark failed: ${updateErr instanceof Error ? updateErr.message : String(updateErr)}`
        );
      }
    }
    return { httpStatus: 500, body: { success: false, reportKey, failedMetrics, error } };
  } finally {
    logRun(reportKey, status, failedMetrics, started);
  }
}
