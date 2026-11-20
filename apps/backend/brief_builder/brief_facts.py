"""One prior-session calculation, one tape window, and the catalyst title rule.

Numbers printed as a completed session come from daily bars: the last bar dated
before asOf, divided by the bar before it, minus 1. A quote is premarket only
when every index cell is timestamped between 4:00 and 9:30 AM ET on asOf.
"""

from __future__ import annotations

import re
from datetime import datetime, time
from typing import Any, Dict, Iterable, List, Optional, Sequence
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
PIN_TOLERANCE = 0.02
INDEX_SYMBOLS = ("SPY", "QQQ", "IWM")

# Company names the name check may treat as a ticker. Ordinary words are absent on purpose.
COMPANY_NAMES = (
    "nvidia", "apple", "microsoft", "alphabet", "google", "amazon", "meta",
    "broadcom", "tesla", "berkshire", "jpmorgan", "netflix", "salesforce",
    "oracle", "adobe", "intel", "amd", "costco", "walmart", "exxon", "visa",
    "mastercard", "lilly", "unitedhealth", "pepsico", "coca-cola", "disney",
)

DOWN_WORD = re.compile(r"\b(plummets?|sinks?|slides?|falls?|drops?)\b", re.I)
UP_WORD = re.compile(r"\b(jumps?|soars?|surges?|rallies|rallied)\b", re.I)
EARNINGS_TITLE = re.compile(
    r"\b(?:reports?(?:\s+\w+){0,3}\s+(?:results|earnings|surprises)|quarterly results|"
    r"q[1-4]\s+earnings|earnings and revenues|beats?\s+estimates)\b",
    re.I,
)
EVENT_WORD = re.compile(
    r"\b(resign\w*|steps down|guidance|outlook|cuts|raises|downgrade|upgrade|"
    r"acquire\w*|merger|recall|probe|lawsuit|offering|fda|contract|results|misses|beats)\b",
    re.I,
)
TEMPLATE_TITLE = re.compile(
    r"Here's the Price|I'd (?:Start )?Buy|I Still Think|Should You Buy|Time to Buy|"
    r"Is It a Buy|Better Buy|Better Value|\bvs\.|^Prediction:|Could \$[\d,]+ Invested|"
    r"Millionaire|Where Will .* Be in|Undervalued\?|Bull of the Day|Breakfast News|"
    r"Stock Market News for|Zacks .* Highlights|featured highlights|feature highlights|"
    r"Analyst Blog|Compared to Estimates|Key Metrics|^\d+ .*Stocks|What's Going on With|"
    r"What's Wrong With|Here's Why",
    re.I,
)
OPINION_TITLE = re.compile(
    r"should you buy|time to buy|better buy|better value|still a buy|i'd start|"
    r"price target|brokerage recommendation",
    re.I,
)
ROUNDUP = re.compile(
    r"[A-Z][A-Za-z0-9.&'-]{1,}(?:\s+[A-Z][A-Za-z0-9.&'-]{1,})?"
    r"\s*,\s*[A-Z][A-Za-z0-9.&'-]{1,}(?:\s+[A-Z][A-Za-z0-9.&'-]{1,})?"
    r"(?:\s*,\s*(?:and\s+)?[A-Z]|\s+and\s+[A-Z])"
)


def prior_session_change(bars: Sequence[Dict[str, Any]], as_of: str) -> Optional[Dict[str, Any]]:
    """Close of the last daily bar dated before asOf, over the bar before it, minus 1.

    Returns percent, the session date, and that session's close. None when two
    bars before asOf are not both present.
    """
    dated = []
    for bar in bars or []:
        day = str(bar.get("date") or "")
        close = bar.get("close")
        if not day or day >= as_of or close in (None, ""):
            continue
        try:
            px = float(close)
        except (TypeError, ValueError):
            continue
        if px <= 0:
            continue
        dated.append((day, px))
    dated.sort()
    if len(dated) < 2:
        return None
    prev_day, prev_close = dated[-2]
    session, close = dated[-1]
    return {
        "pct": (close / prev_close - 1.0) * 100.0,
        "session": session,
        "prev_session": prev_day,
        "close": close,
    }


def pin_percent(stated: Optional[float], bars: Sequence[Dict[str, Any]], as_of: str) -> Dict[str, Any]:
    """Use the bar percent. A stated percent more than 0.02 points away is a miss."""
    computed = prior_session_change(bars, as_of)
    if computed is None:
        return {"pct": stated, "mismatch": False, "session": None, "close": None}
    pct = round(computed["pct"] + 0.0, 2)
    mismatch = stated is not None and abs(stated - computed["pct"]) > PIN_TOLERANCE
    return {
        "pct": pct,
        "mismatch": mismatch,
        "stated": stated,
        "session": computed["session"],
        "close": computed["close"],
    }


def _as_float(value: Any) -> Optional[float]:
    if isinstance(value, (int, float)):
        return float(value)
    if not isinstance(value, str):
        return None
    try:
        return float(value.replace("%", "").replace("+", "").replace(",", ""))
    except ValueError:
        return None


def stated_percent(value: Any) -> Optional[float]:
    return _as_float(value)


def parse_quoted_at(value: Any) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.astimezone(NY) if value.tzinfo else value.replace(tzinfo=NY)
    if isinstance(value, (int, float)):
        raw = float(value)
        if raw > 1e18:
            raw /= 1e9
        elif raw > 1e14:
            raw /= 1e6
        elif raw > 1e11:
            raw /= 1e3
        return datetime.fromtimestamp(raw, tz=NY)
    text = str(value).strip()
    if not text:
        return None
    if text.isdigit():
        return parse_quoted_at(int(text))
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=NY)
    return parsed.astimezone(NY)


def premarket_quote(quoted_at: Any, as_of: str) -> bool:
    """True only for a quote on asOf between 4:00 and 9:30 AM ET."""
    stamp = parse_quoted_at(quoted_at)
    if stamp is None or stamp.date().isoformat() != as_of:
        return False
    clock = stamp.timetz().replace(tzinfo=None)
    return time(4, 0) <= clock < time(9, 30)


def tape_window(quotes: Sequence[Dict[str, Any]], as_of: str) -> Dict[str, Any]:
    """One window for SPY, QQQ and IWM, or no premarket tape.

    Premarket requires every cell to carry its own timestamp inside the window.
    The label uses the latest of those timestamps. Otherwise the caller shows
    the prior close for every cell.
    """
    by_symbol = {}
    for quote in quotes or []:
        symbol = str(quote.get("symbol") or "").upper()
        if symbol in INDEX_SYMBOLS:
            by_symbol[symbol] = quote
    if len(by_symbol) < len(INDEX_SYMBOLS):
        return {"mode": "close", "as_of_label": None, "cells": []}
    if not all(premarket_quote(by_symbol[symbol].get("quoted_at"), as_of) for symbol in INDEX_SYMBOLS):
        return {"mode": "close", "as_of_label": None, "cells": []}
    stamps = [parse_quoted_at(by_symbol[symbol].get("quoted_at")) for symbol in INDEX_SYMBOLS]
    latest = max(stamp for stamp in stamps if stamp is not None)
    cells = []
    for symbol in INDEX_SYMBOLS:
        quote = by_symbol[symbol]
        cells.append({
            "symbol": symbol,
            "pct": stated_percent(quote.get("pct")),
            "price": quote.get("price"),
        })
    label = latest.strftime("%I:%M %p").lstrip("0") + " ET"
    return {"mode": "premarket", "as_of_label": label, "cells": cells}


def floor_pivots(high: float, low: float, close: float) -> Dict[str, float]:
    """Classic floor pivots from one session's high, low and close."""
    pivot = (high + low + close) / 3.0
    span = high - low
    return {
        "S1": 2 * pivot - high,
        "S2": pivot - span,
        "R1": 2 * pivot - low,
        "R2": pivot + span,
    }


def last_session_bar(bars: Sequence[Dict[str, Any]], as_of: str) -> Optional[Dict[str, Any]]:
    dated = [bar for bar in bars or [] if str(bar.get("date") or "") < as_of and bar.get("close")]
    dated.sort(key=lambda bar: str(bar["date"]))
    return dated[-1] if dated else None


def classify_levels(pivots: Dict[str, float], reference: float) -> Dict[str, Any]:
    """Support is below the reference price. Resistance is above it.

    A pivot that landed on the wrong side of the price is reclassified.
    One that equals the price is dropped.
    """
    wrong = []
    for name, value in pivots.items():
        if name.startswith("S") and value >= reference:
            wrong.append(name)
        elif name.startswith("R") and value <= reference:
            wrong.append(name)
    below = sorted((value for value in pivots.values() if value < reference), reverse=True)
    above = sorted(value for value in pivots.values() if value > reference)
    placed = {
        "support": round(below[0], 2) if below else None,
        "support2": round(below[1], 2) if len(below) > 1 else None,
        "resistance": round(above[0], 2) if above else None,
        "resistance2": round(above[1], 2) if len(above) > 1 else None,
        "level_side_wrong": wrong,
    }
    return placed


def levels_for_session(bars: Sequence[Dict[str, Any]], as_of: str, reference: float) -> Dict[str, Any]:
    bar = last_session_bar(bars, as_of)
    if not bar:
        return {"support": None, "support2": None, "resistance": None, "resistance2": None, "level_side_wrong": []}
    pivots = floor_pivots(float(bar["high"]), float(bar["low"]), float(bar["close"]))
    placed = classify_levels(pivots, reference)
    placed["session"] = bar["date"]
    return placed


def weekday_name(iso_day: str) -> str:
    try:
        return datetime.strptime(iso_day, "%Y-%m-%d").strftime("%A")
    except ValueError:
        return "the prior session"


def _names(ticker: str, company: str) -> List[str]:
    tokens = [ticker]
    if ticker == "NVDA":
        tokens.append("Nvidia")
    if ticker == "GOOGL":
        tokens.extend(["Alphabet", "Google"])
    if ticker == "META":
        tokens.extend(["Meta", "Facebook"])
    for raw in re.split(r"[\s,/]+", company or ""):
        word = re.sub(r"[^A-Za-z0-9]", "", raw)
        if len(word) >= 3 and word.lower() not in {"inc", "corp", "corporation", "company", "class", "common", "the"}:
            tokens.append(word)
    return tokens


def title_names(title: str, ticker: str, company: str) -> bool:
    text = title or ""
    for token in _names(ticker, company):
        if re.search(rf"(?<![A-Za-z]){re.escape(token)}(?![A-Za-z])", text, re.I):
            return True
    return False


def is_template_or_opinion(title: str) -> bool:
    text = title or ""
    return bool(TEMPLATE_TITLE.search(text) or OPINION_TITLE.search(text))


def title_qualifies(title: str, ticker: str, company: str, direction: str, ticker_count: int = 1) -> bool:
    """A title that names this company and the direction of the move qualifies.

    Ticker count does not block that case. Opinion and template titles still do.
    A resignation or other single-company event still qualifies when the title
    is not a roundup and the article is not a long list.
    """
    text = (title or "").strip()
    if not text or is_template_or_opinion(text):
        return False
    if not title_names(text, ticker, company):
        return False
    down = bool(DOWN_WORD.search(text))
    up = bool(UP_WORD.search(text))
    if direction == "down" and down and not up:
        return True
    if direction == "up" and up and not down:
        return True
    if down or up:
        return False
    if ticker_count > 3 or ROUNDUP.search(text) or re.search(r"\bhighlights?\b", text, re.I):
        return False
    return bool(EVENT_WORD.search(text) or EARNINGS_TITLE.search(text))


def is_earnings_title(title: str) -> bool:
    return bool(EARNINGS_TITLE.search(title or ""))


def pick_after_hours(
    articles: Iterable[Dict[str, Any]],
    weights: Sequence[Dict[str, Any]],
    *,
    session_close_utc: str,
    published_before: str = "",
) -> Optional[Dict[str, Any]]:
    """Highest-weight name with an earnings headline, else a single-company headline, after the close."""
    weight_of = {str(row.get("ticker") or "").upper(): float(row.get("weight") or 0) for row in weights}
    ranked = [str(row.get("ticker") or "").upper() for row in sorted(weights, key=lambda row: float(row.get("weight") or 0), reverse=True)]
    found: List[tuple] = []
    for article in articles or []:
        ticker = str(article.get("ticker") or "").upper()
        if ticker not in weight_of:
            continue
        published = str(article.get("published_utc") or "")
        if not published or published <= session_close_utc:
            continue
        if published_before and published > published_before:
            continue
        title = str(article.get("title") or article.get("headline") or "")
        count = len(article.get("tickers") or [])
        company = str(article.get("company") or "")
        if not title_names(title, ticker, company):
            continue
        if is_template_or_opinion(title):
            continue
        earnings = is_earnings_title(title)
        single = count <= 2 and not ROUNDUP.search(title)
        if not earnings and not single:
            continue
        found.append((0 if earnings else 1, -weight_of[ticker], published, ticker, title, earnings))
    if not found:
        return None
    found.sort()
    _kind, _weight, _published, ticker, title, earnings = found[0]
    return {"ticker": ticker, "title": title, "earnings": earnings, "rank": ranked.index(ticker) if ticker in ranked else 99}
