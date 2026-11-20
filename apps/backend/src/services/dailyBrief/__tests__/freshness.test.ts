import test from 'node:test';
import assert from 'node:assert/strict';

import { checkArtifactFreshness, easternClock, labelDay } from '../freshness.js';
import type { StoredDailyBrief } from '../types.js';

function atEastern(day: string, hour: number, minute: number): number {
  const guess = Date.parse(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`,
  );
  const shown = easternClock(guess);
  const [year, month, date] = day.split('-').map(Number);
  const wanted = Date.UTC(year, month - 1, date, hour, minute);
  const [sy, sm, sd] = shown.day.split('-').map(Number);
  const actual = Date.UTC(sy, sm - 1, sd, Math.floor(shown.minutes / 60), shown.minutes % 60);
  return guess + (wanted - actual);
}

function stored(args: {
  dateLabel: string;
  generatedAt: string;
  receivedAt: string;
  dataStale?: boolean;
}): StoredDailyBrief {
  return {
    id: 'test',
    date_label: args.dateLabel,
    generated_at: args.generatedAt,
    data_stale: args.dataStale ?? false,
    artifact: {} as StoredDailyBrief['artifact'],
    received_at: args.receivedAt,
  };
}

const today = '2026-11-17';
const sendAt = atEastern(today, 8, 30);

test('reads a weekday label as that calendar date', () => {
  assert.equal(labelDay('Tuesday, November 17, 2026'), '2026-11-17');
});

test('accepts an artifact labelled today and received after 07:00 ET', () => {
  const result = checkArtifactFreshness(
    stored({
      dateLabel: 'Tuesday, November 17, 2026',
      generatedAt: new Date(atEastern(today, 7, 30)).toISOString(),
      receivedAt: new Date(atEastern(today, 7, 31)).toISOString(),
    }),
    sendAt,
  );
  assert.equal(result.ok, true);
});

test("rejects yesterday's artifact even though it is under 36 hours old", () => {
  const result = checkArtifactFreshness(
    stored({
      dateLabel: 'Monday, November 16, 2026',
      generatedAt: new Date(atEastern('2026-11-16', 8, 15)).toISOString(),
      receivedAt: new Date(atEastern('2026-11-16', 8, 16)).toISOString(),
    }),
    sendAt,
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /not today/);
});

test('skips an artifact labelled today that was received the previous evening', () => {
  const result = checkArtifactFreshness(
    stored({
      dateLabel: 'Tuesday, November 17, 2026',
      generatedAt: new Date(atEastern('2026-11-16', 22, 9)).toISOString(),
      receivedAt: new Date(atEastern('2026-11-16', 22, 9)).toISOString(),
    }),
    sendAt,
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /before 07:00 ET/);
});

test('rejects a stale-flagged artifact', () => {
  const result = checkArtifactFreshness(
    stored({
      dateLabel: 'Tuesday, November 17, 2026',
      generatedAt: new Date(atEastern(today, 7, 30)).toISOString(),
      receivedAt: new Date(atEastern(today, 7, 31)).toISOString(),
      dataStale: true,
    }),
    sendAt,
  );
  assert.equal(result.ok, false);
});
