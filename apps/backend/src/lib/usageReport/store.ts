import { supabaseAdmin } from '../supabase.js';

export interface UsageReportPatch {
  status: 'building' | 'sent' | 'failed';
  metrics?: unknown;
  error?: unknown | null;
  sendgridMessageId?: string | null;
  sentAt?: string | null;
}

export interface UsageReportStore {
  claim(reportKey: string): Promise<'created' | 'exists'>;
  update(reportKey: string, patch: UsageReportPatch): Promise<void>;
}

function duplicateKey(error: { code?: string; message?: string }): boolean {
  return error.code === '23505' || /duplicate key/i.test(error.message ?? '');
}

export const supabaseUsageReportStore: UsageReportStore = {
  async claim(reportKey) {
    const { error } = await supabaseAdmin.from('usage_reports').insert({
      report_key: reportKey,
      status: 'building',
    });
    if (!error) return 'created';
    if (duplicateKey(error)) return 'exists';
    throw new Error(error.message);
  },

  async update(reportKey, patch) {
    const row: Record<string, unknown> = { status: patch.status };
    if ('metrics' in patch) row.metrics = patch.metrics;
    if ('error' in patch) row.error = patch.error;
    if ('sendgridMessageId' in patch) row.sendgrid_message_id = patch.sendgridMessageId;
    if ('sentAt' in patch) row.sent_at = patch.sentAt;
    const { error } = await supabaseAdmin.from('usage_reports').update(row).eq('report_key', reportKey);
    if (error) throw new Error(error.message);
  },
};
