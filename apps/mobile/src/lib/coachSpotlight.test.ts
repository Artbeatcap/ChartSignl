import assert from 'node:assert/strict';
import { holeRects, placeCard, visibleHoleBars, type Rect } from './coachSpotlight';

const screen = { width: 360, height: 640 };
const insets = { top: 24, bottom: 48 };

function area(rect: Rect): number {
  return rect.width * rect.height;
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

const lower = placeCard({ x: 16, y: 420, width: 200, height: 48 }, screen, 160, insets);
assert.equal(lower.side, 'top');
assert.equal(lower.top, insets.top + 12);
assert.equal(lower.bottom, null);

const upper = placeCard({ x: 16, y: 80, width: 200, height: 48 }, screen, 160, insets);
assert.equal(upper.side, 'bottom');
assert.equal(upper.bottom, insets.bottom + 12);
assert.equal(upper.top, null);

// The center is in the upper half, so the first choice is the bottom, but that
// card would cover this tall target. The larger free side is still below it,
// and that gap is shorter than the card, so the card gets narrower.
const tall = placeCard({ x: 0, y: 30, width: 360, height: 500 }, screen, 180, insets);
assert.equal(tall.side, 'bottom');
assert.ok(tall.maxWidth < screen.width - 24);

const missing = placeCard(null, screen, 160, insets);
assert.equal(missing.side, 'bottom');
assert.equal(missing.bottom, insets.bottom + 12);

const hole = { x: 40, y: 80, width: 100, height: 50 };
const padding = 8;
const rects = holeRects(hole, padding, screen);
assert.equal(rects.length, 4);
for (let i = 0; i < rects.length; i += 1) {
  for (let j = i + 1; j < rects.length; j += 1) {
    assert.equal(intersects(rects[i], rects[j]), false);
  }
}
const padded = {
  width: hole.width + padding * 2,
  height: hole.height + padding * 2,
};
assert.equal(
  rects.reduce((sum, rect) => sum + area(rect), 0) + padded.width * padded.height,
  screen.width * screen.height,
);

const clamped = holeRects({ x: -30, y: -10, width: 40, height: 20 }, 0, { width: 100, height: 80 });
assert.equal(clamped.length, 4);
assert.ok(clamped.every((rect) => rect.x >= 0 && rect.y >= 0));
assert.ok(clamped.every((rect) => rect.x + rect.width <= 100 && rect.y + rect.height <= 80));

const host = { x: 0, y: 0, width: 360, height: 700 };
const target = { x: 40, y: 200, width: 200, height: 48 };
const local = {
  x: target.x - host.x,
  y: target.y - host.y,
  width: target.width,
  height: target.height,
};
const bars = visibleHoleBars(local, 8, host);
assert.equal(bars.length, 4);
assert.ok(bars.every((bar) => bar.width > 0 && bar.height > 0));

console.log('coachSpotlight tests passed');
