export type SendOutcome =
  | { ok: true; statusCode: 202; messageId?: string }
  | { ok: false; statusCode?: number; error: string };

export function usageReportRecipient(): string | null {
  return process.env.USAGE_REPORT_EMAIL?.trim() || process.env.ADMIN_ALERT_EMAIL?.trim() || null;
}

function fromAddress(): string {
  return (
    process.env.WEEKLY_BRIEF_FROM?.trim() ||
    process.env.DAILY_BRIEF_FROM?.trim() ||
    'ChartSignl <weekly@chartsignl.com>'
  );
}

function messageIdOf(headers: Record<string, unknown> | undefined): string | undefined {
  const header = headers?.['x-message-id'] ?? headers?.['X-Message-Id'];
  if (Array.isArray(header)) return header[0] ? String(header[0]) : undefined;
  return header ? String(header) : undefined;
}

/**
 * Same SendGrid mail client the brief sends use. Status is sent only when
 * SendGrid accepts the message with 202.
 */
export async function sendUsageReportEmail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<SendOutcome> {
  const key = process.env.SENDGRID_API_KEY?.trim();
  if (!key) return { ok: false, error: 'SENDGRID_API_KEY is not configured' };
  const sgMail = (await import('@sendgrid/mail')).default;
  sgMail.setApiKey(key);
  try {
    const [response] = await sgMail.send({
      to: input.to,
      from: fromAddress(),
      subject: input.subject,
      html: input.html,
      text: input.text,
      trackingSettings: {
        clickTracking: { enable: false },
        openTracking: { enable: false },
        subscriptionTracking: { enable: false },
      },
    });
    const statusCode = response?.statusCode;
    const messageId = messageIdOf(response?.headers as Record<string, unknown> | undefined);
    if (statusCode !== 202) {
      return { ok: false, statusCode, error: `SendGrid status ${statusCode ?? 'missing'}` };
    }
    return { ok: true, statusCode: 202, messageId };
  } catch (err) {
    const response = (err as { response?: { statusCode?: number; body?: unknown } }).response;
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, statusCode: response?.statusCode, error: message };
  }
}

/** Plain-text note to ADMIN_ALERT_EMAIL, same recipient the brief QA alert uses. */
export async function sendUsageReportAdminAlert(subject: string, text: string): Promise<void> {
  const to = process.env.ADMIN_ALERT_EMAIL?.trim();
  if (!to) {
    console.error(`[usage_report] admin alert skipped, ADMIN_ALERT_EMAIL is unset: ${subject}`);
    return;
  }
  const sent = await sendUsageReportEmail({ to, subject, html: `<pre>${escapeHtml(text)}</pre>`, text });
  if (!sent.ok) {
    console.error(`[usage_report] admin alert failed: ${sent.error}`);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
