"""Cloudflare Workers AI gives 10,000 free Neurons per UTC day.

The ledger's Neuron figures are estimates (the API reports no usage per call), so this
module only informs the owner. The real stop signal is Cloudflare's own daily-limit
error, which providers raise as QuotaExceeded.
"""

from __future__ import annotations

import threading
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, time, timedelta, timezone

from sqlalchemy import func
from sqlmodel import Session, select

from vidforge.config import Settings
from vidforge.db import engine
from vidforge.models import OK, CostEvent
from vidforge.project import ImageUser
from vidforge.providers.base import UserLimitReached

NEURON = "neuron"


def utc_day_start(now: datetime | None = None) -> datetime:
    now = now or datetime.now(timezone.utc)
    return datetime.combine(now.astimezone(timezone.utc).date(), time.min, tzinfo=timezone.utc)


def next_reset(now: datetime | None = None) -> datetime:
    return utc_day_start(now) + timedelta(days=1)


def neurons_used_today(settings: Settings, now: datetime | None = None) -> float:
    """Estimated Neurons used so far this UTC day, from the ledger."""
    start = utc_day_start(now)
    with Session(engine(settings)) as s:
        total = s.exec(
            select(func.coalesce(func.sum(CostEvent.units), 0.0)).where(
                CostEvent.unit == NEURON,
                CostEvent.owner_id == settings.owner_id,
                CostEvent.created_at >= start,
                CostEvent.created_at < start + timedelta(days=1),
            )
        ).one()
    return float(total)


def neurons_remaining_today(settings: Settings, now: datetime | None = None) -> float:
    return max(0.0, settings.cloudflare_free_neurons_per_day - neurons_used_today(settings, now))


# ----- the daily picture limit of each web app user -----

_in_flight: Counter[tuple[str, str]] = Counter()  # pictures being made now, by (database, user)
_in_flight_lock = threading.Lock()


def images_made_today(settings: Settings, user_id: str, now: datetime | None = None) -> int:
    """Pictures the shared account made for one user so far this UTC day."""
    start = utc_day_start(now)
    with Session(engine(settings)) as s:
        return s.exec(
            select(func.count()).select_from(CostEvent).where(
                CostEvent.user_id == user_id,
                CostEvent.owner_id == settings.owner_id,
                CostEvent.outcome == OK,
                CostEvent.created_at >= start,
                CostEvent.created_at < start + timedelta(days=1),
            )
        ).one()


@contextmanager
def user_image_slot(settings: Settings, user: ImageUser | None) -> Iterator[None]:
    """Hold one of the user's pictures for today while it is made, or raise UserLimitReached.
    Pictures in progress count too, so requests sent side by side cannot pass the limit. The
    ledger row must be written before the slot is given back."""
    if user is None or user.daily_images is None or user.own_account:
        yield
        return
    key = (str(settings.db_path), user.id)
    with _in_flight_lock:
        if images_made_today(settings, user.id) + _in_flight[key] >= user.daily_images:
            reset = next_reset()
            raise UserLimitReached(
                f"You have used your {user.daily_images} pictures for today. Finished pictures are kept. "
                f"You can make more after {reset:%Y-%m-%d %H:%M} UTC, or connect your own Cloudflare account on the Images page.",
                resets_at=reset,
            )
        _in_flight[key] += 1
    try:
        yield
    finally:
        with _in_flight_lock:
            _in_flight[key] -= 1
