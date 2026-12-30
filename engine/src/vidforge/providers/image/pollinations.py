"""Pollinations' free Classic image endpoint. Free and needs no account or key, which makes it
the default when no Cloudflare key is set.

The model is not FLUX, whatever `model=flux` says: Classic serves one model, DreamShaper 8 LCM
(a Stable Diffusion 1.5 fine-tune, "sana" in Pollinations' registry), and every reply carries
`x-model-used: sana` (checked December 2026). `model` and sizes above 768x768 in area are
ignored; the text encoder reads 75 CLIP tokens of the prompt (see PROMPT_TOKEN_BUDGET).

Docs: https://github.com/pollinations/pollinations/blob/master/APIDOCS.md

The image comes back from one GET request:
  https://image.pollinations.ai/prompt/{prompt}?width=&height=&seed=&model=flux&nologo=true

Anonymous use is rate limited to one image every 45 seconds per IP (HTTP 402 FREE_LIMIT,
"Retry after Ns"), so without a key this provider waits 46 seconds between requests, the
pipeline sends them one by one, and a rate-limit answer is retried after the time the
service asks for. An optional POLLINATIONS_TOKEN (or POLLINATIONS_API_KEY) from
https://enter.pollinations.ai lifts the limit and the spacing drops to a few seconds. Free services change: if this one stops
answering, set VF_IMAGE_PROVIDER to a Cloudflare model instead.
"""

from __future__ import annotations

import io
import re
import threading
import time
from pathlib import Path
from urllib.parse import quote

import httpx
from PIL import Image
from pydantic import SecretStr

from vidforge.providers.base import ImageResult, ProviderError
from vidforge.providers.http import default_client, raise_for_status
from vidforge.providers.image.util import fit_to

API_URL = "https://image.pollinations.ai/prompt/"
MAX_PROMPT_CHARS = 1500
PROMPT_TOKEN_BUDGET = 75
# Generated at half the output size (same aspect ratio) and resized: quick, and well
# inside what the free tier serves. (Checked December 2026: without a key the service
# serves at most about 1024x576 pixels whatever is asked for, as a JPEG.)
REQUEST_SIZES = {False: (1280, 720), True: (720, 1280)}
# Without a key the service ignores nologo=true and stamps "pollinations.ai" in the
# bottom-right corner, inside the bottom 6% of the picture. That strip is cut off and
# the rest is centre-cropped back to the video's shape. With a key the picture is clean.
LOGO_BAND = 0.075
# A thin margin is trimmed all round as well: the model often draws a picture-frame border
# a few pixels wide, which would otherwise show at the top and sides of every clip.
EDGE_TRIM = 0.02
MIN_INTERVAL_S = 6.0  # with a key
FREE_INTERVAL_S = 46.0  # without a key: the free tier allows 1 image every 45 s per IP
# 402 FREE_LIMIT: one picture every 45 s without a key. 503 "at its limit": the free service
# is busy; it says how long to wait, and the wait is honoured like a rate limit.
RATE_LIMIT_CODES = (402, 429, 503)
_RETRY_AFTER = re.compile(r"retry after\s+(\d+(?:\.\d+)?)\s*s", re.IGNORECASE)


def retry_after_hint(resp: httpx.Response) -> float | None:
    """Seconds to wait, from the Retry-After header or the "Retry after 38s" text."""
    header = resp.headers.get("retry-after")
    if header:
        try:
            return float(header)
        except ValueError:
            pass
    m = _RETRY_AFTER.search(resp.text[:2000])
    return float(m.group(1)) if m else None


def strip_logo(img: Image.Image, stamped: bool) -> Image.Image:
    """Trim the frame border the model likes to draw and, on a free-tier picture, the
    watermark strip along the bottom."""
    w, h = img.size
    trim_w, trim_h = round(w * EDGE_TRIM), round(h * EDGE_TRIM)
    bottom = h - round(h * LOGO_BAND) if stamped else h - trim_h
    return img.crop((trim_w, trim_h, w - trim_w, bottom))


class PollinationsFlux:
    name = "pollinations_flux"
    price_per_image_usd = 0.0
    prompt_hint = ""
    max_concurrency = 1
    # Words past this are never read by the model (SD 1.5 CLIP window); see brands.compose_image_prompt.
    prompt_token_budget = PROMPT_TOKEN_BUDGET

    def __init__(
        self,
        token: SecretStr | None = None,
        *,
        client: httpx.Client | None = None,
        min_interval_s: float | None = None,
        clock=time.monotonic,
        sleep=time.sleep,
    ):
        self._token = token
        self._client = client or default_client()
        if min_interval_s is None:
            min_interval_s = MIN_INTERVAL_S if token else FREE_INTERVAL_S
        self._min_interval = min_interval_s
        self._clock, self._sleep = clock, sleep
        self._lock = threading.Lock()
        self._last = float("-inf")

    def _wait_turn(self) -> None:
        with self._lock:
            wait = self._last + self._min_interval - self._clock()
            if wait > 0:
                self._sleep(wait)
            self._last = self._clock()

    def generate(
        self,
        prompt: str,
        width: int,
        height: int,
        seed: int | None,
        reference_image: Path | None,
        out_path: Path,
    ) -> ImageResult:
        if reference_image is not None:
            raise ProviderError(f"{self.name} does not support reference images")
        req_w, req_h = REQUEST_SIZES[height > width]
        if width <= 1280 and height <= 1280:
            req_w, req_h = width, height  # thumbnails are small enough to ask for directly
        params = {"width": req_w, "height": req_h, "model": "flux", "nologo": "true", "private": "true"}
        if seed is not None:
            params["seed"] = seed
        headers = {"Authorization": f"Bearer {self._token.get_secret_value()}"} if self._token else {}
        self._wait_turn()
        try:
            resp = self._client.get(
                API_URL + quote(prompt[:MAX_PROMPT_CHARS], safe=""), params=params, headers=headers,
                follow_redirects=True,
            )
        except httpx.TimeoutException as exc:
            raise ProviderError(f"{self.name} timed out: {type(exc).__name__}", retryable=True) from exc
        except httpx.TransportError as exc:
            raise ProviderError(f"{self.name} network error: {type(exc).__name__}", retryable=True) from exc
        if resp.status_code in RATE_LIMIT_CODES:
            body = resp.text[:2000]
            hint = retry_after_hint(resp)
            if resp.status_code in (429, 503) or hint is not None or "FREE_LIMIT" in body:
                wait = (hint if hint is not None else self._min_interval) + 2.0
                with self._lock:
                    # Hold every later request until the service is ready again.
                    self._last = self._clock() + wait - self._min_interval
                what = "busy" if resp.status_code == 503 else "rate limited"
                raise ProviderError(
                    f"{self.name} {what} (HTTP {resp.status_code}), retrying in {wait:.0f}s. "
                    "Set POLLINATIONS_TOKEN in engine/.env to lift the limit",
                    retryable=True,
                    retry_after=wait,
                )
        raise_for_status(resp, self.name)
        try:
            original = Image.open(io.BytesIO(resp.content))
            original.load()
        except Exception as exc:  # noqa: BLE001 - an error page instead of a picture
            raise ProviderError(
                f"{self.name} did not return a picture ({resp.headers.get('content-type', 'unknown type')})",
                retryable=True,
            ) from exc
        orig_w, orig_h = original.size
        out_path.parent.mkdir(parents=True, exist_ok=True)
        clean = strip_logo(original.convert("RGB"), self._token is None)
        # The cleaned picture at the model's own size, kept so a changed finish can start
        # again from it without another request (see pipeline.images.refinish).
        clean.save(out_path.with_name(f"{out_path.stem}_original.png"), "PNG")
        fit_to(clean, width, height).save(out_path, "PNG")
        return ImageResult(
            out_path, width, height, 0.0, resp.headers.get("x-request-id"),
            original_width=orig_w, original_height=orig_h,
        )
