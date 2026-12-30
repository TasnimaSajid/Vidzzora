"""Shared Cloudflare Workers AI plumbing for the image providers.

Both models answer with {"result": {"image": <base64 JPEG>}, "success": true, "errors": []}.
The API never reports Neurons used. A figure is only marked measured once the owner has
matched it against the dashboard (klein at 1024x576); the rest are estimates. Cloudflare's
own daily-limit error is the real stop signal.
"""

from __future__ import annotations

import base64
import io
from pathlib import Path

import httpx
from PIL import Image
from pydantic import SecretStr

from vidforge.providers.base import ImageResult, ProviderError, QuotaExceeded
from vidforge.providers.http import default_client
from vidforge.providers.image.util import fit_to
from vidforge.quota import NEURON, next_reset

RUN_URL = "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}"

# Cloudflare error code for "you have used up your daily free allocation of 10,000 neurons".
DAILY_LIMIT_CODE = 4006
DAILY_LIMIT_HINTS = ("daily free allocation", "neurons")


class CloudflareImageProvider:
    """Base for one-request-per-call image models. Subclasses set name, model and
    neurons_per_image, and build the request in `_request_kwargs`."""

    name: str
    model: str
    price_per_image_usd = 0.0  # free plan: calls past the allowance fail instead of billing
    prompt_hint = ""
    max_prompt_chars = 2048
    neurons_per_image: float

    def __init__(self, account_id: str, api_token: SecretStr, *, client: httpx.Client | None = None):
        self._url = RUN_URL.format(account_id=account_id, model=self.model)
        self._token = api_token
        self._client = client or default_client()

    def _request_kwargs(self, prompt: str, portrait: bool = False) -> dict:
        raise NotImplementedError

    def _spent(self, message: str, *, retryable: bool = False) -> ProviderError:
        """An error for a request that may have been billed. Whether it was is unknown, so the
        Neurons are always an estimate."""
        return ProviderError(
            message, retryable=retryable, units=self.neurons_per_image, unit=NEURON, estimated=True
        )

    def _run(self, prompt: str, portrait: bool = False) -> dict:
        try:
            resp = self._client.post(
                self._url,
                headers={"Authorization": f"Bearer {self._token.get_secret_value()}"},
                **self._request_kwargs(prompt[: self.max_prompt_chars], portrait),
            )
        except httpx.TimeoutException as exc:
            # The request reached Cloudflare and may have run, so count its Neurons.
            raise self._spent(f"{self.name} timed out: {type(exc).__name__}", retryable=True) from exc
        except httpx.TransportError as exc:
            raise ProviderError(f"{self.name} network error: {type(exc).__name__}", retryable=True) from exc

        try:
            data = resp.json()
        except ValueError:
            data = {}
        if not isinstance(data, dict):
            data = {}
        if resp.status_code < 400 and data.get("success", True):
            return data

        errors = data.get("errors") or []
        message = "; ".join(f"{e.get('code')}: {e.get('message')}" for e in errors) or resp.text[:500]
        is_daily_limit = any(
            e.get("code") == DAILY_LIMIT_CODE
            or all(h in str(e.get("message", "")).lower() for h in DAILY_LIMIT_HINTS)
            for e in errors
        )
        if is_daily_limit:
            reset = next_reset()
            raise QuotaExceeded(
                f"{self.name}: Cloudflare says the free daily Neurons are used up ({message}). "
                f"The allowance resets at {reset:%Y-%m-%d %H:%M} UTC.",
                resets_at=reset,
            )
        if resp.status_code in (401, 403):
            raise ProviderError(
                f"Cloudflare refused the sign-in for this image account (HTTP {resp.status_code}: {message}). "
                "Connect the account again, or check its token"
            )
        raise ProviderError(
            f"{self.name} HTTP {resp.status_code}: {message}",
            retryable=resp.status_code >= 500 or resp.status_code == 429,
        )

    def generate(
        self,
        prompt: str,
        width: int,
        height: int,
        seed: int | None,  # ignored: neither model documents a seed setting
        reference_image: Path | None,
        out_path: Path,
    ) -> ImageResult:
        if reference_image is not None:
            raise ProviderError(f"{self.name} does not support reference images in version 1")
        data = self._run(prompt, portrait=height > width)

        # From here the Neurons are spent, so every failure carries them.
        try:
            raw = base64.b64decode((data.get("result") or data)["image"])
            original = Image.open(io.BytesIO(raw))
            original.load()
        except Exception as exc:  # noqa: BLE001 - any decode problem is a validation failure
            raise self._spent(
                f"{self.name} returned an unreadable image: {type(exc).__name__}: {exc}"
            ) from exc

        orig_w, orig_h = original.size
        out_path.parent.mkdir(parents=True, exist_ok=True)
        ext = (original.format or "JPEG").lower().replace("jpeg", "jpg")
        # Keep the untouched file: there is no seed, so it can never be generated again.
        out_path.with_name(f"{out_path.stem}_original.{ext}").write_bytes(raw)
        fit_to(original.convert("RGB"), width, height).save(out_path, "PNG")
        return ImageResult(
            path=out_path,
            width=width,
            height=height,
            cost_usd=0.0,
            provider_request_id=None,
            units=self._neurons(orig_w, orig_h),
            unit=NEURON,
            estimated=self._is_estimate(orig_w, orig_h),
            original_width=orig_w,
            original_height=orig_h,
        )

    def _neurons(self, width: int, height: int) -> float:
        return self.neurons_per_image

    def _is_estimate(self, width: int, height: int) -> bool:
        """Cloudflare reports no usage per call, so figures are estimates unless the owner has
        matched this model and size against the dashboard."""
        return True
