"""Shared HTTP error mapping for paid providers: timeouts, 5xx and 429 are retryable,
other 4xx fail fast. The retry loop itself lives in `vidforge.ledger`."""

from __future__ import annotations

import httpx

from vidforge.providers.base import ProviderError


def raise_for_status(resp: httpx.Response, provider: str) -> None:
    if resp.status_code < 400:
        return
    message = resp.text[:500]
    raise ProviderError(
        f"{provider} HTTP {resp.status_code}: {message}",
        retryable=resp.status_code >= 500 or resp.status_code == 429,
    )


def default_client() -> httpx.Client:
    return httpx.Client(timeout=httpx.Timeout(180.0, connect=15.0))
