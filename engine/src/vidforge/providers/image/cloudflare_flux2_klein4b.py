"""FLUX.2 [klein] 4B on Cloudflare Workers AI. The default image provider.

Docs (checked 2026-10-13):
  https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/
  https://developers.cloudflare.com/changelog/post/2026-01-15-flux-2-klein-4b-workers-ai/

The request is multipart form-data with `prompt`, `width` and `height` (256-1920 each);
steps are fixed at 4. Asking for 1024x576 returns exactly 1024x576, a true 16:9 frame,
so nothing is cropped and no composition hint is needed.

Billing: 26.05 Neurons per whole 512x512 output tile. The owner confirmed this on the
dashboard for 1024x576 (8 images = 833.6 Neurons on 2026-10-13, so 104.2 each = 4 tiles).
Other sizes use the same rule but are flagged as estimates until measured.
"""

from __future__ import annotations

import math

import httpx
from pydantic import SecretStr

from vidforge.providers.image._cloudflare import CloudflareImageProvider

REQUEST_SIZE = (1024, 576)
NEURONS_PER_TILE = 26.05
MEASURED_SIZES = {(1024, 576)}


def neurons_for(width: int, height: int) -> float:
    return round(math.ceil(width / 512) * math.ceil(height / 512) * NEURONS_PER_TILE, 2)


class CloudflareFlux2Klein4B(CloudflareImageProvider):
    name = "cloudflare_flux2_klein4b"
    model = "@cf/black-forest-labs/flux-2-klein-4b"
    prompt_hint = ""
    neurons_per_image = neurons_for(*REQUEST_SIZE)  # 104.2

    def __init__(self, account_id: str, api_token: SecretStr, *, client: httpx.Client | None = None):
        super().__init__(account_id, api_token, client=client)

    def _request_kwargs(self, prompt: str, portrait: bool = False) -> dict:
        # (None, value) makes httpx send plain form fields in a multipart body.
        # 9:16 videos ask for the same tile count turned on its side (576x1024).
        w, h = REQUEST_SIZE[::-1] if portrait else REQUEST_SIZE
        return {
            "files": {
                "prompt": (None, prompt),
                "width": (None, str(w)),
                "height": (None, str(h)),
            }
        }

    def _neurons(self, width: int, height: int) -> float:
        return neurons_for(width, height)

    def _is_estimate(self, width: int, height: int) -> bool:
        return (width, height) not in MEASURED_SIZES
