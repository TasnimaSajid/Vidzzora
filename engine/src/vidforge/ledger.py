"""The only place paid image calls are made from. It owns the retry loop so that every
request attempt — successful, retried or failed — becomes its own cost_event row."""

from __future__ import annotations

import time
from collections.abc import Callable
from pathlib import Path

from vidforge.config import Settings
from vidforge.db import record_cost
from vidforge.models import FAILED, OK, QUOTA_STOP, RETRY
from vidforge.project import ImageUser
from vidforge.providers.base import ImageProvider, ImageResult, ProviderError, QuotaExceeded
from vidforge.quota import user_image_slot

MAX_BACKOFF_S = 60.0  # the doubling wait between tries stops growing here
MAX_BUSY_TRIES = 40  # and a busy service is asked at most this often within the patience window


def generate_image_logged(
    settings: Settings,
    provider: ImageProvider,
    *,
    user: ImageUser | None = None,
    **request,
) -> ImageResult:
    """Generate one image for `user`, counted against their daily limit. Raises UserLimitReached
    without asking the provider when the limit is used up. See `_generate` for the arguments."""
    if provider.name.startswith("fake_"):
        user = None  # dry runs cost nothing, so they count for nobody
    with user_image_slot(settings, user):
        return _generate(settings, provider, user_id=user.id if user else None, **request)


def _generate(
    settings: Settings,
    provider: ImageProvider,
    *,
    user_id: str | None,
    prompt: str,
    width: int,
    height: int,
    out_path: Path,
    seed: int | None = None,
    project_id: str | None = None,
    scene_index: int | None = None,
    note: str = "",
    content_key: str | None = None,
    retries: int | None = None,
    base_delay: float = 1.0,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> ImageResult:
    """Generate one image with up to `retries` retries on timeouts, 5xx and rate limits.

    A busy or rate-limited service says when to try again; it is waited out for up to
    `settings.image_patience_s` seconds in all, however many tries that takes, because the
    free services are busy for minutes at a time. 4xx errors fail fast. A QuotaExceeded
    error is never retried: it is recorded and re-raised so the run can pause.
    """
    retries = settings.image_retries if retries is None else retries
    patience_ends: float | None = None

    def row(attempt: int, outcome: str, *, units=0.0, unit="image", estimated=False, cost=0.0, detail=""):
        if provider.name.startswith("fake_"):
            return  # dry runs reach no provider, so they leave the ledger alone
        record_cost(
            settings,
            provider=provider.name,
            cost_usd=cost,
            user_id=user_id,
            project_id=project_id,
            scene_index=scene_index,
            units=units,
            unit=unit,
            estimated=estimated,
            attempt=attempt,
            outcome=outcome,
            content_key=content_key,
            note=" | ".join(x for x in (note, detail) if x) or None,
        )

    attempt = 0
    while True:
        attempt += 1
        try:
            res = provider.generate(prompt, width, height, seed, None, out_path)
        except QuotaExceeded as exc:
            row(attempt, QUOTA_STOP, detail=str(exc))
            raise
        except ProviderError as exc:
            if exc.retryable and exc.retry_after:
                now = clock()
                if patience_ends is None:
                    patience_ends = now + settings.image_patience_s
                will_retry = now < patience_ends and attempt <= MAX_BUSY_TRIES
            else:
                will_retry = exc.retryable and attempt <= retries
            row(
                attempt,
                RETRY if will_retry else FAILED,
                units=exc.units,
                unit=exc.unit,
                estimated=exc.estimated,
                cost=exc.cost_usd,
                detail=str(exc),
            )
            if not will_retry:
                raise
            delay = min(base_delay * 2 ** (attempt - 1), MAX_BACKOFF_S)
            if exc.retry_after:
                # The provider said how long to wait (a rate limit): honour it.
                delay = max(delay, exc.retry_after)
            sleep(delay)
            continue
        row(attempt, OK, units=res.units, unit=res.unit, estimated=res.estimated, cost=res.cost_usd)
        return res
