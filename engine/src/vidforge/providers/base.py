"""Provider interfaces. Every external model sits behind one of these, so a provider
can be swapped through config without touching the pipeline.

Providers make ONE request per call and never retry on their own: retries belong to
`vidforge.ledger`, which writes a ledger row for every attempt.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Protocol, runtime_checkable


class ProviderError(Exception):
    """A provider call failed. `retryable` tells callers whether trying again can help."""

    def __init__(
        self,
        message: str,
        *,
        retryable: bool = False,
        cost_usd: float = 0.0,
        units: float = 0.0,
        unit: str = "image",
        estimated: bool = False,
        retry_after: float | None = None,
    ):
        super().__init__(message)
        self.retryable = retryable
        # Seconds the provider asked us to wait before the next attempt (rate limits).
        self.retry_after = retry_after
        # What the failed call may still have consumed, so the ledger stays honest.
        self.cost_usd = cost_usd
        self.units = units
        self.unit = unit
        self.estimated = estimated


class QuotaExceeded(ProviderError):
    """The provider's free allowance is used up. Never retried: the run must pause
    until `resets_at` (or until the owner switches provider)."""

    def __init__(self, message: str, *, resets_at: datetime):
        super().__init__(message, retryable=False)
        self.resets_at = resets_at


class UserLimitReached(QuotaExceeded):
    """This web app user has had their pictures for today. The provider was not asked, and
    other users can go on."""


@dataclass(frozen=True)
class AudioResult:
    path: Path
    duration_seconds: float
    sample_rate: int
    cost_usd: float = 0.0


@dataclass(frozen=True)
class ImageResult:
    path: Path
    width: int
    height: int
    cost_usd: float
    provider_request_id: str | None = None
    units: float = 1.0  # provider billing units used: images, or Neurons on Cloudflare
    unit: str = "image"
    estimated: bool = False  # True when `units` is a guess, not a figure from the provider
    original_width: int | None = None  # size the model returned, before crop and resize
    original_height: int | None = None


@runtime_checkable
class TTSProvider(Protocol):
    name: str

    def synthesize(self, text: str, voice: str, speed: float, out_path: Path) -> AudioResult: ...


@runtime_checkable
class ImageProvider(Protocol):
    name: str
    price_per_image_usd: float
    # Composition words added to every prompt for this model ("" when it frames 16:9 itself).
    prompt_hint: str

    def generate(
        self,
        prompt: str,
        width: int,
        height: int,
        seed: int | None,
        reference_image: Path | None,
        out_path: Path,
    ) -> ImageResult: ...
