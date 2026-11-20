/**
 * Morning brief completeness guard and the Nov 6 email layout.
 * Run: npm test briefCompleteness
 */
import assert from 'node:assert/strict';
import type { DailyContent } from '../../services/dailyBrief/types.js';
import { renderDailyBriefEmail } from '../../services/dailyBrief/renderEmail.js';
import type { CalendarRow } from '../weekAhead.js';
import { FLOW_DRIVEN_WHY } from '../moversFilter.js';
import { assertBriefComplete, guardMorningBrief, toShortBrief } from '../briefCompleteness.js';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

function brief(
  overrides: Partial<Omit<DailyContent, 'sections'>> & { sections?: Partial<DailyContent['sections']> } = {}
): DailyContent {
  const base: DailyContent = {
    schema_version: 1,
    date_label: 'Tuesday, November 10, 2026',
    generated_at: '08:15 ET',
    data_stale: false,
    preheader: 'The overnight story is NVDA.',
    tape: [
      { symbol: 'SPY', price: '$753.52', pct: 0.09 },
      { symbol: 'QQQ', price: '$676.85', pct: -0.43 },
      { symbol: 'IWM', price: '$282.76', pct: 0.08 },
      { symbol: 'VIX', price: '20.05', pct: 0.65 },
    ],
    sectors: [{ name: 'Technology', etf: 'XLK', pct: 1.2 }],
    movers: [
      { ticker: 'NVDA', pct: '-4.27%', dir: 'down', why: 'Nvidia fell after the board opened an investigation.' },
      { ticker: 'AVGO', pct: '+8.78%', dir: 'up', why: 'Broadcom rallied with the same semiconductor bid.' },
    ],
    levels: { spy: { support: '744.00', resistance: '758.40' } },
    catalyst_bullets: [{ date: 'Tue', event: 'CPI', why: 'Sets the rate path.' }],
    headlines: [
      { headline: 'CPI is due before the open', summary: 'Inflation print.' },
      { headline: 'Fed speakers follow the number', summary: 'Five officials.' },
      { headline: 'Nvidia investigation widens the tape', summary: 'Board review.' },
    ],
    sections: {
      opening_bias: 'The overnight story is NVDA. Session bias stays defensive until CPI lands.',
      session_setup_html:
        '<p>Yesterday every sector finished green. The advance was wide.</p><p>This morning QQQ is slipping while SPY holds. VIX is nudging higher.</p>',
      key_level_note: 'Watch SPY 758.40. A failure puts 744 in play.',
      todays_watch_html: '<p>CPI is the session-defining event.</p>',
      biggest_risk: 'A hot CPI print pressures the bid. The NVDA headline then becomes part of a broader risk-off.',
    },
  };
  return {
    ...base,
    ...overrides,
    sections: { ...base.sections, ...overrides.sections },
    movers: overrides.movers ?? base.movers,
    headlines: overrides.headlines ?? base.headlines,
  };
}

await test('a brief with no Opening Bias retries once, then sends thin with one alert', async () => {
  const thin = brief({ sections: { opening_bias: '' } });
  const alerts: string[] = [];
  let retries = 0;
  const guarded = await guardMorningBrief({
    content: thin,
    retry: async () => {
      retries += 1;
      return thin;
    },
    alert: async (subject) => {
      alerts.push(subject);
    },
  });
  assert.equal(retries, 1);
  assert.deepEqual(alerts, ['BRIEF SENT THIN morning 2026-11-10']);
  assert.equal(guarded.complete, false);
  assert.equal(guarded.content.sections.opening_bias, '');
  assert.equal(guarded.content.sections.session_setup_html, '');
  assert.equal(guarded.content.headlines.length, 3);
  assert.ok(guarded.missing.some((gap) => gap.section === 'Opening Bias'));
});

await test('a brief where every mover reason is the placeholder is incomplete', () => {
  const content = brief({
    movers: [
      { ticker: 'NVDA', pct: '-4.27%', dir: 'down', why: FLOW_DRIVEN_WHY },
      { ticker: 'AVGO', pct: '+8.78%', dir: 'up', why: '' },
      { ticker: 'GFL', pct: '-14.12%', dir: 'down', why: FLOW_DRIVEN_WHY },
    ],
  });
  const result = assertBriefComplete(content);
  assert.equal(result.complete, false);
  const movers = result.missing.find((gap) => gap.section === 'Movers');
  assert.ok(movers);
  assert.equal(movers.reason, '0 real mover reason(s)');
});

await test('a complete morning brief is left alone and does not alert', async () => {
  const alerts: string[] = [];
  let retries = 0;
  const guarded = await guardMorningBrief({
    content: brief(),
    retry: async () => {
      retries += 1;
      return brief();
    },
    alert: async (subject) => {
      alerts.push(subject);
    },
  });
  assert.equal(retries, 0);
  assert.deepEqual(alerts, []);
  assert.equal(guarded.complete, true);
  assert.equal(guarded.content.sections.opening_bias.includes('NVDA'), true);
});

await test('the short version keeps the tape and drops written sections', () => {
  const short = toShortBrief(brief());
  assert.equal(short.tape.length, 4);
  assert.equal(short.sectors.length, 1);
  assert.equal(short.movers.length, 2);
  assert.equal(short.movers.every((mover) => mover.why === ''), true);
  assert.equal(short.preheader, '');
  assert.equal(short.sections.key_level_note, '');
});

const calendar: CalendarRow[] = [
  {
    kind: 'macro',
    tier: 'today',
    date: '2026-11-10',
    headline: 'CPI',
    body: 'Inflation print before the open.',
    estimated: false,
    weekday: 'Tuesday',
  },
];

await test('a complete fixture renders the preheader, linked tickers, and the Friday section order', () => {
  const content = brief();
  const html = renderDailyBriefEmail({
    content,
    unsubscribeUrl: 'https://api.chartsignl.com/api/daily-brief/unsubscribe?token=preview',
    calendar,
  });
  assert.ok(html.includes('The overnight story is NVDA'));
  assert.ok(html.includes('https://www.chartsignl.com/analyze?ticker=SPY'));
  assert.ok(html.includes('https://www.chartsignl.com/analyze?ticker=NVDA'));
  assert.ok(html.includes('width="50%"'));
  const order = [
    'Opening bias',
    'Session Setup',
    'Sector Scorecard',
    'Movers',
    'Levels for Today',
    'The line that matters',
    "Today's Watch",
    'Headlines in Focus',
    'The biggest risk',
    'On the Calendar',
    'Pull these levels up on live charts',
  ];
  let cursor = -1;
  for (const marker of order) {
    const at = html.indexOf(marker);
    assert.ok(at > cursor, marker);
    cursor = at;
  }
  assert.equal(html.includes('Hey guys'), false);
});

console.log(`\n${passed} completeness tests passed`);
