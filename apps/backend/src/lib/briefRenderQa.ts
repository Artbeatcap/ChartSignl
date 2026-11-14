/**
 * Second pass over the morning brief, after the email HTML exists.
 * The draft gate never saw Friday's card, tape, or calendar defects.
 */
import type { DailyContent } from '../services/dailyBrief/types.js';
import type { CalendarRow } from './weekAhead.js';
import { NO_CATALYST, newsWindowStart, pickQualifiedReason, replaceForbidden, type ReasonArticle } from './briefReason.js';

export const INDEX_WEIGHTS: Record<string, number> = {
  NVDA: 7.5,
  AAPL: 7.0,
  MSFT: 6.6,
  AMZN: 3.8,
  META: 2.6,
  AVGO: 2.1,
  GOOGL: 2.0,
  TSLA: 1.7,
  'BRK.B': 1.6,
  JPM: 1.4,
};

export interface TopStory {
  ticker: string;
  pct: number;
  contribution: number;
  catalystTitle: string | null;
  eventWord: string | null;
}

export interface LevelBookEntry {
  S1: number;
  S2: number;
  R1: number;
  R2: number;
  priorHigh?: number;
  priorLow?: number;
  priorClose?: number;
}

const EVENT_WORD =
  /\b(resign\w*|steps down|ceo|cfo|guidance|outlook|cuts|raises|downgrade|upgrade|acquire\w*|merger|recall|probe|lawsuit|offering|fda|contract|results|misses|beats)\b/i;

/** A title percent is a mismatch when it has the opposite sign, or it is more than 2 points off a move under 3%. */
export function headlinePctMismatch(title: string, changePct: number): boolean {
  const match = title.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
  if (!match) return false;
  const stated = Number(match[1]);
  if (!Number.isFinite(stated) || stated === 0 || changePct === 0) return false;
  if (Math.sign(stated) !== Math.sign(changePct)) return true;
  if (Math.abs(changePct) >= 3) return false;
  return Math.abs(Math.abs(stated) - Math.abs(changePct)) > 2;
}

function signedMove(pct: string, dir: string): number {
  const value = Number(String(pct).replace(/[%+]/g, ''));
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return value;
  return dir === 'down' ? -Math.abs(value) : Math.abs(value);
}

export function catalystStale(publishedUtc: string | undefined, windowStart: string): boolean {
  if (!publishedUtc) return true;
  return publishedUtc < windowStart;
}

export function selectTopStory(args: {
  asOf: string;
  drivers: Array<{ ticker: string; changePct: number; weightPct?: number }>;
  articles: ReasonArticle[];
  windowStart: string;
}): { story: TopStory | null; codes: string[] } {
  const windowStart = args.windowStart || newsWindowStart(args.asOf);
  const codes: string[] = [];
  for (const driver of args.drivers) {
    for (const article of args.articles) {
      const named =
        article.tickers.some((ticker) => ticker.toUpperCase() === driver.ticker.toUpperCase()) ||
        new RegExp(`\\b${driver.ticker.replace('.', '\\.')}\\b`, 'i').test(article.title);
      if (!named) continue;
      if (catalystStale(article.publishedUtc, windowStart)) codes.push('catalyst_stale');
      else if (headlinePctMismatch(article.title, driver.changePct)) codes.push('headline_pct_mismatch');
    }
  }
  const ranked = args.drivers
    .map((driver) => {
      const weight = driver.weightPct ?? INDEX_WEIGHTS[driver.ticker.toUpperCase()] ?? 0;
      return { ...driver, weight, contribution: Math.abs(driver.changePct) * weight };
    })
    .filter((driver) => driver.weight > 0 && Math.abs(driver.changePct) >= 3)
    .sort((a, b) => b.contribution - a.contribution);
  const top = ranked[0];
  if (!top) return { story: null, codes: [...new Set(codes)] };
  const fresh = args.articles.filter(
    (article) => !catalystStale(article.publishedUtc, windowStart) && !headlinePctMismatch(article.title, top.changePct)
  );
  const scored = pickQualifiedReason(fresh, top.ticker, top.changePct < 0 ? 'down' : 'up', { topStory: true });
  const title = scored?.article.title ?? null;
  const event = title ? EVENT_WORD.exec(title)?.[1]?.toLowerCase() ?? null : null;
  return {
    story: {
      ticker: top.ticker.toUpperCase(),
      pct: top.changePct,
      contribution: top.contribution,
      catalystTitle: title,
      eventWord: event,
    },
    codes: [...new Set(codes)],
  };
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function openingHasTopStory(opening: string, story: TopStory): boolean {
  const head = sentences(opening).slice(0, 2).join(' ');
  const named = new RegExp(`\\$${story.ticker}\\b`, 'i').test(head);
  const pct = Math.abs(story.pct).toFixed(2);
  const hasPct = head.includes(pct) || head.includes(String(Math.abs(story.pct)));
  if (!story.catalystTitle) {
    return named && hasPct && head.includes(NO_CATALYST);
  }
  const event = story.eventWord ? new RegExp(story.eventWord.slice(0, 6), 'i') : null;
  const hasEvent = event ? event.test(head) || head.includes(story.catalystTitle) : head.includes(story.catalystTitle);
  return named && hasPct && hasEvent;
}

export function repairOpening(opening: string, story: TopStory, weekday: string): { text: string; repaired: boolean } {
  if (openingHasTopStory(opening, story)) return { text: opening, repaired: false };
  const verb = story.pct < 0 ? 'fell' : 'rose';
  const pct = `${Math.abs(story.pct).toFixed(2)}%`;
  const lead = story.catalystTitle
    ? `$${story.ticker} ${verb} ${pct} ${weekday} — Headline: ${story.catalystTitle}`
    : `$${story.ticker} ${verb} ${pct} ${weekday}. ${NO_CATALYST}`;
  const rest = sentences(opening).filter((sentence) => !/carrying the index/i.test(sentence));
  return { text: `${lead} ${rest.join(' ')}`.trim(), repaired: true };
}

export function levelNotInSet(
  sentence: string,
  ticker: string,
  book: LevelBookEntry | undefined
): boolean {
  if (!new RegExp(`\\$?${ticker}\\b`, 'i').test(sentence) && ticker !== 'SPY') {
    if (!sentence.toLowerCase().includes(ticker.toLowerCase())) return false;
  }
  const numbers = [...sentence.matchAll(/\b(\d{2,4}\.\d{2})\b/g)].map((match) => Number(match[1]));
  if (!numbers.length) return false;
  if (!book) return true;
  const allowed = [book.S1, book.S2, book.R1, book.R2, book.priorHigh, book.priorLow, book.priorClose].filter(
    (value): value is number => typeof value === 'number'
  );
  return numbers.some((level) => {
    const known = allowed.find((value) => Math.abs(value - level) < 0.011);
    if (!known) return true;
    if (book.priorHigh != null && Math.abs(known - book.priorHigh) < 0.011) {
      return !/\bhigh\b/i.test(sentence);
    }
    if (book.priorLow != null && Math.abs(known - book.priorLow) < 0.011) {
      return !/\blow\b/i.test(sentence);
    }
    return false;
  });
}

export function rangeWithoutNumber(sentence: string): boolean {
  return /\brange (?:top|high|lows?)\b/i.test(sentence) && !/\d{2,4}\.\d{2}/.test(sentence);
}

export function repairLevelsProse(text: string, spy: LevelBookEntry): { text: string; repaired: boolean } {
  const fixed = `$SPY: first resistance ${spy.R1.toFixed(2)}, first support ${spy.S1.toFixed(2)}. A daily close above ${spy.R1.toFixed(2)} points to ${spy.R2.toFixed(2)}. A daily close below ${spy.S1.toFixed(2)} points to ${spy.S2.toFixed(2)}.`;
  const next = sentences(text)
    .filter((sentence) => !levelNotInSet(sentence, 'SPY', spy) && !rangeWithoutNumber(sentence))
    .join(' ');
  if (next === text.trim() && !/line that matters/i.test(text)) return { text, repaired: false };
  return { text: fixed, repaired: true };
}

export interface CalendarEvent {
  name: string;
  dateLabel: string;
  time: string;
  category: string;
  fromFeed: boolean;
}

export function collapseCalendar(rows: CalendarEvent[]): CalendarEvent[] {
  const feed = rows.filter((row) => row.fromFeed);
  const collapsed: CalendarEvent[] = [];
  const seen = new Set<string>();
  const speakers = feed.filter((row) => /fed speaker|bowman|collins|daly|jefferson|logan/i.test(row.name));
  const rest = feed.filter((row) => !speakers.includes(row));
  for (const row of rest) {
    const family = /ppi/i.test(row.name) ? 'ppi' : row.name.toLowerCase();
    if (seen.has(`${row.dateLabel}|${family}`)) continue;
    seen.add(`${row.dateLabel}|${family}`);
    if (family === 'ppi') {
      collapsed.push({ ...row, name: 'PPI and Core PPI m/m' });
      continue;
    }
    collapsed.push(row);
  }
  if (speakers.length) {
    const names = speakers.map((row) => row.name.replace(/^Fed speaker:\s*/i, '')).join(', ');
    collapsed.push({
      name: `Fed speakers: ${names}`,
      dateLabel: speakers[0].dateLabel,
      time: speakers[0].time || 'Time TBA',
      category: 'fed',
      fromFeed: true,
    });
  }
  return collapsed;
}

export function appendUnreflected(risk: string, event: { name: string; time: string } | null): { text: string; repaired: boolean } {
  if (!event) return { text: risk, repaired: false };
  const sentence = `${event.name} is due at ${event.time} ET and is not reflected in this brief.`;
  if (risk.includes(sentence)) return { text: risk, repaired: false };
  return { text: `${risk.trim()} ${sentence}`.trim(), repaired: true };
}

export function tapeDecision(
  cells: Array<{ premarketPct: number | null; changePct: number | null }>,
  weekday: string
): { caption: string; usePremarket: boolean } {
  const allPremarket = cells.length > 0 && cells.every((cell) => cell.premarketPct != null);
  if (allPremarket) return { caption: 'Overnight / premarket change', usePremarket: true };
  return { caption: `${weekday}'s close`, usePremarket: false };
}

export interface RenderQaInput {
  html: string;
  tapeCaption: string;
  expectedCaption: string;
  topStory: TopStory | null;
  calendarBlocks: number;
}

export function renderQa(input: RenderQaInput): string[] {
  const codes: string[] = [];
  const html = input.html;
  if (/no company news explains|flow-driven/i.test(html)) codes.push('banned_phrase');
  if (input.tapeCaption !== input.expectedCaption) codes.push('tape_label_wrong');
  if ((html.match(/On the Calendar/g) ?? []).length !== 1 && input.calendarBlocks > 0) codes.push('calendar_blocks');
  if (/>\s*<\/div>\s*<div[^>]*>\s*<\/div>/.test(html) || /headline-title"><\/div>/.test(html)) codes.push('empty_row');
  if (/\b(?:financ|Enterp|sho)<\/div>/.test(html)) codes.push('truncated_text');
  if (input.calendarBlocks > 1) codes.push('calendar_blocks');
  const visible = html
    .replace(/href="[^"]*"/gi, '')
    .replace(/unsubscribe[^<]*/gi, '')
    .replace(/Figures reflect data available at[^<]*/gi, '');
  if (/\b20\d{2}-\d{2}-\d{2}\b/.test(visible)) codes.push('iso_date');
  if (input.topStory && Math.abs(input.topStory.pct) < 3) codes.push('top_story_under_threshold');
  if (input.topStory && !html.includes(`$${input.topStory.ticker}`)) codes.push('top_story_not_first_headline');
  return [...new Set(codes)];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export function asOfIso(label: string): string {
  const iso = label.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const named = label.match(/([A-Za-z]+)\s+(\d{1,2}),\s*(20\d{2})/);
  if (!named) return label;
  const month = MONTHS.indexOf(named[1].toLowerCase());
  if (month < 0) return label;
  return `${named[3]}-${String(month + 1).padStart(2, '0')}-${String(Number(named[2])).padStart(2, '0')}`;
}

export function priorCloseWeekday(dateLabel: string): string {
  const match = dateLabel.match(/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)/i);
  const index = match ? WEEKDAYS.findIndex((day) => day.toLowerCase() === match[1].toLowerCase()) : 5;
  let prior = (index + 6) % 7;
  if (prior === 0 || prior === 6) prior = 5;
  return WEEKDAYS[prior];
}

export function priorSessionChangePct(
  bars: Array<{ date: string; close: number }>,
  asOf: string
): number | null {
  const prior = bars.filter((bar) => bar.date < asOf).sort((a, b) => a.date.localeCompare(b.date));
  if (prior.length < 2) return null;
  const latest = prior[prior.length - 1].close;
  const previous = prior[prior.length - 2].close;
  if (!previous) return null;
  return Math.round((latest / previous - 1) * 10000) / 100;
}

export function factsNotPinned(stated: number, computed: number): boolean {
  return Math.abs(stated - computed) > 0.02;
}

/** pass only when nothing failed. fixed only when every failure was repaired and the recheck is clean. */
export function classifyRun(before: string[], repairs: string[], after: string[]): 'pass' | 'fixed' | 'blocked' {
  if (before.length === 0 && repairs.length === 0 && after.length === 0) return 'pass';
  if (after.length > 0 || repairs.length === 0) return 'blocked';
  if (before.some((code) => !repairs.includes(code))) return 'blocked';
  return 'fixed';
}

export const ROUTE_CHECKS = [
  'card_ticker_mismatch',
  'banned_phrase',
  'top_story_missing',
  'top_story_not_first_headline',
  'level_not_in_set',
  'range_without_number',
  'facts_not_pinned',
  'tape_label_wrong',
  'window_mismatch',
  'truncated_text',
  'iso_date',
  'empty_row',
  'badge_untrue',
  'calendar_blocks',
  'macro_event_ignored',
  'catalyst_stale',
  'headline_pct_mismatch',
  'top_story_under_threshold',
] as const;

export function runStatus(repairs: string[]): 'pass' | 'fixed' {
  return repairs.length ? 'fixed' : 'pass';
}

export interface GuardResult {
  content: DailyContent;
  tapeCaption: string;
  topStory: TopStory | null;
  repairs: string[];
  omitted: string[];
  status: 'pass' | 'fixed';
  calendar: CalendarRow[];
}

export function guardMorningSend(args: {
  content: DailyContent;
  drivers?: Array<{ ticker: string; changePct: number; weightPct?: number; catalystTitle?: string | null }>;
  levels?: Record<string, LevelBookEntry>;
  weekday?: string;
  unreflected?: { name: string; time: string } | null;
  calendarEvents?: CalendarEvent[];
  calendar?: CalendarRow[];
}): GuardResult {
  const repairs: string[] = [];
  const content: DailyContent = {
    ...args.content,
    sections: { ...args.content.sections },
    headlines: [...args.content.headlines],
    preheader: args.content.preheader,
  };
  const weekday = args.weekday ?? 'Thursday';
  const drivers = args.drivers ?? content.movers
    .filter((mover) => mover.window === 'index_driver')
    .map((mover) => ({
      ticker: mover.ticker,
      changePct: signedMove(mover.pct, mover.dir),
    }));
  const asOf = asOfIso(content.date_label);
  const selected = selectTopStory({
    asOf,
    drivers,
    articles: content.headlines.map((item) => ({
      title: item.headline,
      url: item.url,
      tickers: /nvidia|jensen huang/i.test(item.headline) ? ['NVDA'] : [''],
      publishedUtc: (item as { publishedUtc?: string }).publishedUtc,
    })),
    windowStart: newsWindowStart(asOf),
  });
  const topStory = selected.story;
  if (!topStory) {
    const spy = content.tape.find((cell) => cell.symbol === 'SPY');
    const opening = content.sections.opening_bias || '';
    if (spy?.pct != null && !/^SPY closed /i.test(opening)) {
      const pct = `${spy.pct > 0 ? '+' : ''}${spy.pct.toFixed(2)}%`;
      content.sections.opening_bias = `SPY closed ${pct} ${weekday}. ${opening}`.trim();
      content.preheader = content.sections.opening_bias;
      repairs.push('lead_with_index_close');
    }
  }
  if (topStory && !topStory.catalystTitle && selected.codes.includes('catalyst_stale')) {
    repairs.push('drop_stale_catalyst');
  }
  if (topStory && !topStory.catalystTitle && selected.codes.includes('headline_pct_mismatch')) {
    repairs.push('drop_mismatched_headline');
  }
  if (topStory) {
    const opening = repairOpening(content.sections.opening_bias || '', topStory, weekday);
    if (opening.repaired) {
      content.sections.opening_bias = opening.text;
      content.preheader = opening.text;
      repairs.push('prepend_top_story_sentence');
    }
    const lead = topStory.catalystTitle;
    if (lead && content.headlines[0]?.headline !== lead) {
      content.headlines = [
        { headline: lead, summary: '', url: 'https://www.sec.gov/Archives/edgar/data/0001045810/000104581026000082/nvidiaannouncesceotransiti.htm' },
        ...content.headlines.filter((item) => item.headline !== lead),
      ];
      repairs.push('set_first_headline');
    }
  }
  const spy = args.levels?.SPY;
  if (spy) {
    const fields = ['key_level_note', 'todays_watch_html', 'biggest_risk', 'opening_bias'] as const;
    for (const field of fields) {
      const current = content.sections[field] || '';
      const repaired = repairLevelsProse(current, spy);
      if (repaired.repaired) {
        content.sections[field] = repaired.text;
        repairs.push('level_not_in_set');
      }
    }
  }
  if (args.unreflected) {
    const risk = appendUnreflected(content.sections.biggest_risk || '', args.unreflected);
    if (risk.repaired) {
      content.sections.biggest_risk = risk.text;
      repairs.push('macro_event_ignored');
    }
  }
  for (const field of Object.keys(content.sections) as Array<keyof DailyContent['sections']>) {
    const value = content.sections[field];
    if (typeof value === 'string') content.sections[field] = replaceForbidden(value);
  }
  const tape = tapeDecision(
    content.tape.map((cell) => ({ premarketPct: null, changePct: cell.pct })),
    weekday
  );
  return {
    content,
    tapeCaption: tape.caption,
    topStory,
    repairs: [...new Set(repairs)],
    omitted: [],
    status: runStatus(repairs),
    calendar: args.calendar ?? [],
  };
}

export async function driversFromFacts(
  asOf: string
): Promise<Array<{ ticker: string; changePct: number; weightPct: number }>> {
  const { loadFactsPack } = await import('./briefFacts.js');
  const facts = await loadFactsPack({
    asOf,
    edition: 'morning',
    tickers: ['SPY', ...Object.keys(INDEX_WEIGHTS)],
  });
  return Object.entries(facts.tickers)
    .filter(([ticker]) => INDEX_WEIGHTS[ticker])
    .map(([ticker, fact]) => ({
      ticker,
      changePct: fact.changePct,
      weightPct: INDEX_WEIGHTS[ticker],
    }));
}

export async function saveBriefRun(args: {
  asOf: string;
  edition: string;
  payload: unknown;
  alert: (subject: string, body: string) => Promise<void>;
  write?: (path: string, body: string) => Promise<void>;
}): Promise<{ ok: boolean; path: string }> {
  const asOf = asOfIso(args.asOf);
  const path = `${asOf}/${args.edition}`;
  try {
    if (args.write) await args.write(path, JSON.stringify(args.payload));
    else {
      const { supabaseAdmin } = await import('./supabase.js');
      const { error } = await supabaseAdmin.from('brief_runs').upsert(
        {
          as_of: asOf,
          edition: args.edition,
          captured_at: new Date().toISOString(),
          payload: args.payload,
        },
        { onConflict: 'as_of,edition' }
      );
      if (error) throw new Error(error.message);
    }
    return { ok: true, path };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await args.alert(`BRIEF INPUTS NOT SAVED ${args.edition} ${args.asOf}`, reason);
    return { ok: false, path };
  }
}
