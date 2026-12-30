"""MiniMax image-01 text-to-image. Paid fallback at $0.0035 per image. API docs:
https://platform.minimax.io/docs/api-reference/image-generation-t2i

Checked 2026-10-10: custom width/height go up to 2048 (multiples of 8) when aspect_ratio
is omitted, so 16:9 is requested at 2048x1152 and resized to the target with Lanczos.
"""

from __future__ import annotations

import base64
import io
from pathlib import Path

import httpx
from PIL import Image
from pydantic import SecretStr

from vidforge.providers.base import ImageResult, ProviderError
from vidforge.providers.http import default_client, raise_for_status
from vidforge.providers.image.util import fit_to

API_URL = "https://api.minimax.io/v1/image_generation"
REQUEST_SIZE = (2048, 1152)  # largest 16:9 the model accepts

# base_resp.status_code values that are worth retrying (rate limit, server busy).
RETRYABLE_CODES = {1000, 1001, 1002, 1013, 1039}


class MiniMaxImage01:
    name = "minimax_image01"
    price_per_image_usd = 0.0035
    prompt_hint = ""

    def __init__(self, api_key: SecretStr, *, client: httpx.Client | None = None):
        self._key = api_key
        self._client = client or default_client()

    def _post(self, body: dict) -> dict:
        try:
            resp = self._client.post(
                API_URL,
                json=body,
                headers={"Authorization": f"Bearer {self._key.get_secret_value()}"},
            )
        except httpx.TimeoutException as exc:
            # The request may have run and been charged.
            raise ProviderError(
                f"{self.name} timed out: {type(exc).__name__}",
                retryable=True,
                cost_usd=self.price_per_image_usd,
                units=1,
                estimated=True,
            ) from exc
        except httpx.TransportError as exc:
            raise ProviderError(f"{self.name} network error: {type(exc).__name__}", retryable=True) from exc
        raise_for_status(resp, self.name)
        data = resp.json()
        status = (data.get("base_resp") or {}).get("status_code", 0)
        if status != 0:
            msg = (data.get("base_resp") or {}).get("status_msg", "")
            raise ProviderError(
                f"{self.name} error {status}: {msg}", retryable=status in RETRYABLE_CODES
            )
        return data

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
            raise ProviderError(f"{self.name} does not support reference images in version 1")
        body: dict = {
            "model": "image-01",
            "prompt": prompt[:1500],
            "width": REQUEST_SIZE[0],
            "height": REQUEST_SIZE[1],
            "response_format": "base64",
            "n": 1,
            "prompt_optimizer": False,
        }
        if seed is not None:
            body["seed"] = seed

        data = self._post(body)

        # From here the image is paid for, so every failure carries the cost.
        cost = self.price_per_image_usd * int((data.get("metadata") or {}).get("success_count", 1))
        request_id = data.get("id")
        try:
            b64 = (data.get("data") or {}).get("image_base64") or []
            img = Image.open(io.BytesIO(base64.b64decode(b64[0]))).convert("RGB")
        except Exception as exc:  # noqa: BLE001 - any decode problem is a validation failure
            raise ProviderError(
                f"{self.name} returned an unreadable image (request {request_id}): {exc}",
                cost_usd=cost,
                units=1,
            ) from exc

        orig_w, orig_h = img.size
        out_path.parent.mkdir(parents=True, exist_ok=True)
        fit_to(img, width, height).save(out_path, "PNG")
        return ImageResult(
            out_path, width, height, cost, request_id, original_width=orig_w, original_height=orig_h
        )
