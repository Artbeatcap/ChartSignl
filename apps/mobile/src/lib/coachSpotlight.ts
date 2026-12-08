/** On for this measurement build so a release install still prints one line per change. */
export const COACH_DEBUG = true;

let lastCoachLog = '';

export function logCoach(message: string): void {
  if (!COACH_DEBUG || message === lastCoachLog) return;
  lastCoachLog = message;
  console.log(message);
}

export function formatCoachRect(rect: Rect | null): string {
  if (!rect) return 'null';
  return `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`;
}

/** The dark panels CoachSpotlight draws. Zero-size edges are dropped. */
export function visibleHoleBars(localHole: Rect, padding: number, frame: WindowBox): Rect[] {
  return holeRects(localHole, padding, frame).filter((bar) => bar.width > 0 && bar.height > 0);
}

/** Window coordinates of a coach target, or of one dark rectangle around it. */
export type Rect = { x: number; y: number; width: number; height: number };

export type WindowBox = { width: number; height: number };

export type EdgeInsets = { top: number; bottom: number };

export type CardPlacement = {
  side: 'top' | 'bottom';
  /** Distance from the top of the window. Null when the card sits at the bottom. */
  top: number | null;
  /** Distance from the bottom of the window. Null when the card sits at the top. */
  bottom: number | null;
  maxWidth: number;
};

const CARD_GAP = 12;

/**
 * Put the card on the opposite side of the screen from the target.
 * A tall target uses whichever side has more room, and a narrower card, so the
 * card does not cover the window. No rect keeps today's bottom placement.
 */
export function placeCard(
  targetRect: Rect | null,
  window: WindowBox,
  cardHeight: number,
  insets: EdgeInsets,
): CardPlacement {
  const edge = CARD_GAP;
  const maxWidth = Math.max(0, window.width - edge * 2);
  const topInset = insets.top + edge;
  const bottomInset = insets.bottom + edge;

  if (!targetRect) {
    return { side: 'bottom', top: null, bottom: bottomInset, maxWidth };
  }

  const freeAbove = targetRect.y - topInset;
  const freeBelow = window.height - bottomInset - (targetRect.y + targetRect.height);
  const center = targetRect.y + targetRect.height / 2;
  let side: 'top' | 'bottom' = center >= window.height / 2 ? 'top' : 'bottom';

  if (overlaps(side, targetRect, window.height, cardHeight, topInset, bottomInset)) {
    side = freeAbove >= freeBelow ? 'top' : 'bottom';
  }

  const free = side === 'top' ? freeAbove : freeBelow;
  const width = free < cardHeight ? Math.min(maxWidth, Math.round(window.width * 0.72)) : maxWidth;

  return side === 'top'
    ? { side, top: topInset, bottom: null, maxWidth: width }
    : { side, top: null, bottom: bottomInset, maxWidth: width };
}

function overlaps(
  side: 'top' | 'bottom',
  target: Rect,
  windowHeight: number,
  cardHeight: number,
  topInset: number,
  bottomInset: number,
): boolean {
  const cardTop = side === 'top' ? topInset : windowHeight - bottomInset - cardHeight;
  const cardBottom = cardTop + cardHeight;
  return cardBottom > target.y && cardTop < target.y + target.height;
}

/**
 * Four rectangles that cover `window` except the padded hole.
 * The hole is clamped to the window, so a target past the edge does not draw outside it.
 * Zero-size rectangles are kept so the result is always four and still non-overlapping.
 */
export function holeRects(rect: Rect, padding: number, window: WindowBox): Rect[] {
  const left = clamp(rect.x - padding, 0, window.width);
  const top = clamp(rect.y - padding, 0, window.height);
  const right = clamp(rect.x + rect.width + padding, 0, window.width);
  const bottom = clamp(rect.y + rect.height + padding, 0, window.height);
  const holeWidth = Math.max(0, right - left);
  const holeHeight = Math.max(0, bottom - top);
  return [
    { x: 0, y: 0, width: window.width, height: top },
    { x: 0, y: bottom, width: window.width, height: Math.max(0, window.height - bottom) },
    { x: 0, y: top, width: left, height: holeHeight },
    { x: left + holeWidth, y: top, width: Math.max(0, window.width - (left + holeWidth)), height: holeHeight },
  ];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** True when the target is missing or not fully inside the area left after the card reserve. */
export function targetNeedsScroll(
  rect: Rect | null,
  windowHeight: number,
  insets: EdgeInsets,
  cardReserve = 200,
): boolean {
  if (!rect) return true;
  const top = insets.top;
  const bottom = windowHeight - insets.bottom - cardReserve;
  return rect.y < top || rect.y + rect.height > bottom;
}

/** Scroll offset that places the target's top about 30% down the window. */
export function scrollOffsetForTarget(
  currentOffset: number,
  targetWindowY: number,
  windowHeight: number,
): number {
  return Math.max(0, currentOffset + (targetWindowY - windowHeight * 0.3));
}
