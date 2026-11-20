import type { DailyContent } from '../services/dailyBrief/types.js';
import { FLOW_DRIVEN_WHY } from './moversFilter.js';

/** One missing piece of a morning brief, with the reason it failed the check. */
export interface BriefGap {
  section: string;
  reason: string;
}

export const COMPLETENESS_BUDGET_MS = 10 * 60 * 1000;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** "Tuesday, November 10, 2026" → 2026-11-10. Falls back to the label when it has no date. */
export function briefAsOfFromLabel(label: string): string {
  const single = label.match(/([A-Za-z]+)\s+(\d{1,2}),\s*(20\d{2})/);
  if (!single) return label;
  const month = MONTHS.indexOf(single[1].toLowerCase());
  if (month < 0) return label;
  return `${single[3]}-${pad(month + 1)}-${pad(Number(single[2]))}`;
}

function plain(text: string | undefined): string {
  return (text ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sentenceCount(text: string | undefined): number {
  const body = plain(text);
  if (!body) return 0;
  return body
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0).length;
}

function realMoverReason(why: string | undefined): boolean {
  const text = (why ?? '').trim();
  return text.length > 0 && text !== FLOW_DRIVEN_WHY;
}

/**
 * A morning brief is complete only when the written sections and the news rows
 * are all present. Other editions are not gated here. Returns the gaps; it does
 * not throw, so the send path can retry and then send the short version.
 */
export function assertBriefComplete(
  brief: DailyContent,
  edition: 'morning' | 'close' = 'morning'
): { complete: boolean; missing: BriefGap[] } {
  if (edition !== 'morning') return { complete: true, missing: [] };
  const missing: BriefGap[] = [];

  const biasSentences = sentenceCount(brief.sections?.opening_bias);
  if (biasSentences < 2) {
    missing.push({
      section: 'Opening Bias',
      reason: biasSentences === 0 ? 'missing' : `${biasSentences} sentence`,
    });
  }

  const setupSentences = sentenceCount(brief.sections?.session_setup_html);
  if (setupSentences < 3) {
    missing.push({
      section: 'Session Setup',
      reason: setupSentences === 0 ? 'missing' : `${setupSentences} sentence(s)`,
    });
  }

  const headlines = brief.headlines?.length ?? 0;
  if (headlines < 3) {
    missing.push({
      section: 'Headlines in Focus',
      reason: headlines === 0 ? 'missing' : `${headlines} row(s)`,
    });
  }

  const realMovers = (brief.movers ?? []).filter((mover) => realMoverReason(mover.why)).length;
  if (realMovers < 2) {
    missing.push({
      section: 'Movers',
      reason: `${realMovers} real mover reason(s)`,
    });
  }

  const watchProse = plain(brief.sections?.todays_watch_html).length > 0;
  const watchRows = brief.catalyst_bullets?.length ?? 0;
  if (!watchProse && watchRows < 1) {
    missing.push({
      section: "Today's Watch",
      reason: 'no prose and no event rows',
    });
  }

  return { complete: missing.length === 0, missing };
}

/** Deterministic sections only: tape, sectors, movers, levels, and calendar stay. */
export function toShortBrief(content: DailyContent): DailyContent {
  return {
    ...content,
    preheader: '',
    headlines: content.headlines,
    catalyst_bullets: content.catalyst_bullets,
    movers: content.movers.map((mover) => ({ ...mover, why: '' })),
    sections: {
      greeting: '',
      opening_bias: '',
      session_setup_html: '',
      key_level_note: '',
      todays_watch_html: '',
      biggest_risk: '',
      signoff: '',
    },
  };
}

export function logBriefCompleteness(
  asOf: string,
  edition: string,
  complete: boolean,
  missing: BriefGap[]
): void {
  const line = JSON.stringify({ event: 'brief_completeness', asOf, edition, complete, missing });
  if (complete) console.log(line);
  else console.error(line);
}

/**
 * After the QA gate. One retry of the missing input, inside the 10-minute budget.
 * A brief that is still thin is replaced with the short version and one alert.
 */
export async function guardMorningBrief(args: {
  content: DailyContent;
  edition?: 'morning' | 'close';
  retry: () => Promise<DailyContent>;
  alert: (subject: string, body: string) => Promise<void>;
  startedAt?: number;
  budgetMs?: number;
}): Promise<{ content: DailyContent; complete: boolean; missing: BriefGap[]; retried: boolean }> {
  const edition = args.edition ?? 'morning';
  if (edition !== 'morning') {
    return { content: args.content, complete: true, missing: [], retried: false };
  }

  const startedAt = args.startedAt ?? Date.now();
  const budgetMs = args.budgetMs ?? COMPLETENESS_BUDGET_MS;
  let content = args.content;
  let { missing } = assertBriefComplete(content, edition);
  let retried = false;

  if (missing.length && Date.now() - startedAt < budgetMs) {
    retried = true;
    try {
      content = await args.retry();
    } catch (err) {
      console.error(
        `[brief_qa] completeness retry failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    missing = assertBriefComplete(content, edition).missing;
  }

  const asOf = briefAsOfFromLabel(content.date_label);
  const complete = missing.length === 0;
  logBriefCompleteness(asOf, edition, complete, missing);
  if (complete) return { content, complete, missing, retried };

  const subject = `BRIEF SENT THIN ${edition} ${asOf}`;
  const body = missing.map((gap) => `- ${gap.section}: ${gap.reason}`).join('\n');
  try {
    await args.alert(subject, body);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'admin_alert',
        subject,
        delivered: false,
        reason: err instanceof Error ? err.message : String(err),
      })
    );
  }
  return { content: toShortBrief(content), complete: false, missing, retried };
}
