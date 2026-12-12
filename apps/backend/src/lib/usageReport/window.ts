import type { UsageWindow } from './types.js';

const NY = 'America/New_York';

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

interface CivilTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
}

function nyParts(instant: Date): CivilTime {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: NY,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const bag: Record<string, string> = {};
  for (const part of dtf.formatToParts(instant)) {
    if (part.type !== 'literal') bag[part.type] = part.value;
  }
  let hour = Number(bag.hour);
  // A few ICU builds report midnight as 24:00 while keeping that calendar date.
  if (hour === 24) hour = 0;
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour,
    minute: Number(bag.minute),
    second: Number(bag.second),
    weekday: bag.weekday,
  };
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  delta: number
): { year: number; month: number; day: number } {
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
  };
}

/** UTC instant of a New York civil time. The offset is read from the zone, not hardcoded. */
export function nyCivilToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0
): Date {
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let i = 0; i < 4; i++) {
    const parts = nyParts(new Date(utc));
    const got = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const want = Date.UTC(year, month - 1, day, hour, minute, second);
    const diff = want - got;
    if (diff === 0) return new Date(utc);
    utc += diff;
  }
  return new Date(utc);
}

function isoWeekKey(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/**
 * The reported week is the 7 full New York days that ended at the most recent
 * Monday 00:00. A Monday 07:10 run therefore covers the previous Monday
 * through that Monday, and does not include the hours after midnight.
 */
export function usageWindow(now: Date): UsageWindow {
  const parts = nyParts(now);
  const weekday = WEEKDAY_INDEX[parts.weekday];
  if (weekday === undefined) {
    throw new Error(`Could not read New York weekday from ${parts.weekday}`);
  }
  const daysSinceMonday = (weekday + 6) % 7;
  const thisMonday = addCalendarDays(parts.year, parts.month, parts.day, -daysSinceMonday);
  const end = nyCivilToUtc(thisMonday.year, thisMonday.month, thisMonday.day);
  const startCivil = addCalendarDays(thisMonday.year, thisMonday.month, thisMonday.day, -7);
  const start = nyCivilToUtc(startCivil.year, startCivil.month, startCivil.day);
  const priorCivil = addCalendarDays(startCivil.year, startCivil.month, startCivil.day, -7);
  const priorStart = nyCivilToUtc(priorCivil.year, priorCivil.month, priorCivil.day);
  const mondayLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: NY,
    month: 'short',
    day: 'numeric',
  }).format(start);

  return {
    start,
    end,
    priorStart,
    priorEnd: start,
    reportKey: isoWeekKey(startCivil.year, startCivil.month, startCivil.day),
    mondayLabel,
    timeZone: NY,
  };
}
