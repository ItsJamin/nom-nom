"""Real-time SSE event broker and smart grocery unit merging helpers."""

import json
import queue
import threading
from typing import Any

# Metric conversion tables to canonical base units
MASS_TO_GRAMS = {"mg": 0.001, "g": 1.0, "kg": 1000.0}
VOL_TO_ML = {"ml": 1.0, "cl": 10.0, "dl": 100.0, "l": 1000.0}


def normalize_unit(unit: str | None) -> str:
    """Normalize unit string consistently."""
    if not unit:
        return ""
    u = unit.strip()
    if u in ("×", "x", "X"):
        return ""
    return u


def merge_amounts(
    amount_a: float | None,
    unit_a: str,
    amount_b: float | None,
    unit_b: str,
) -> tuple[bool, float | None, str]:
    """Try to combine two quantities with compatible units.

    Returns (merged_ok, combined_amount, combined_unit).
    """
    ua = normalize_unit(unit_a)
    ub = normalize_unit(unit_b)
    ua_cf = ua.casefold()
    ub_cf = ub.casefold()

    # Exact unit match (case-insensitive)
    if ua_cf == ub_cf:
        if amount_a is None and amount_b is None:
            return True, None, ua or ub
        total = float(amount_a or 0) + float(amount_b or 0)
        return True, round(total, 4), ua or ub

    # Mass conversion (mg / g / kg)
    if ua_cf in MASS_TO_GRAMS and ub_cf in MASS_TO_GRAMS:
        if amount_a is None or amount_b is None:
            return False, None, ""
        total_g = float(amount_a) * MASS_TO_GRAMS[ua_cf] + float(amount_b) * MASS_TO_GRAMS[ub_cf]
        if total_g >= 1000:
            return True, round(total_g / 1000.0, 3), "kg"
        return True, round(total_g, 2), "g"

    # Volume conversion (ml / cl / dl / l)
    if ua_cf in VOL_TO_ML and ub_cf in VOL_TO_ML:
        if amount_a is None or amount_b is None:
            return False, None, ""
        total_ml = float(amount_a) * VOL_TO_ML[ua_cf] + float(amount_b) * VOL_TO_ML[ub_cf]
        if total_ml >= 1000:
            return True, round(total_ml / 1000.0, 3), "l"
        return True, round(total_ml, 2), "ml"

    # One side has empty unit and amount is None -> compatible fallback
    if ua == "" and amount_a is None:
        return True, amount_b, ub
    if ub == "" and amount_b is None:
        return True, amount_a, ua

    return False, None, ""


class EventBroker:
    """Thread-safe in-memory pub/sub broker for per-household and global SSE updates."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[int, set[queue.Queue[str]]] = {}

    def subscribe(self, user_id: int) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=64)
        with self._lock:
            self._subscribers.setdefault(user_id, set()).add(q)
        return q

    def unsubscribe(self, user_id: int, q: queue.Queue[str]) -> None:
        with self._lock:
            subs = self._subscribers.get(user_id)
            if subs:
                subs.discard(q)
                if not subs:
                    self._subscribers.pop(user_id, None)

    def _enqueue(self, q: queue.Queue[str], payload: str) -> None:
        try:
            q.put_nowait(payload)
        except queue.Full:
            # Drop oldest event to keep stream fresh
            try:
                q.get_nowait()
                q.put_nowait(payload)
            except queue.Empty:
                pass

    def publish_user(self, user_id: int, event_type: str, data: dict[str, Any] | None = None) -> None:
        """Broadcast an SSE event to all connected clients of a single household."""
        message = f"event: {event_type}\ndata: {json.dumps(data or {})}\n\n"
        with self._lock:
            targets = list(self._subscribers.get(user_id, ()))
        for q in targets:
            self._enqueue(q, message)

    def publish_all(self, event_type: str, data: dict[str, Any] | None = None) -> None:
        """Broadcast an SSE event to all connected households (e.g. shared item catalog update)."""
        message = f"event: {event_type}\ndata: {json.dumps(data or {})}\n\n"
        with self._lock:
            targets = [q for subs in self._subscribers.values() for q in subs]
        for q in targets:
            self._enqueue(q, message)


broker = EventBroker()
