export async function postDailyBriefAlert(message: string): Promise<void> {
  const text = `[ChartSignl Morning Brief] ${message}`;
  console.warn(`[daily-brief] ALERT: ${message}`);
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  const channel = process.env.SLACK_BRIEF_CHANNEL?.trim() || '#chartsignl-weeklybrief';
  try {
    if (token) {
      const response = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ channel, text }),
      });
      const body = (await response.json()) as { ok?: boolean; error?: string; channel?: string };
      if (!body.ok) console.error('[daily-brief] Slack alert failed:', body.error);
      return;
    }
    const webhookUrl = process.env.ALERT_WEBHOOK_URL;
    if (!webhookUrl) return;
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  } catch (err) {
    console.error('[daily-brief] Failed to post alert:', err);
  }
}
