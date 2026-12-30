"""FLUX.1 [schnell] on Cloudflare Workers AI. Selectable fallback; klein is the default.

Docs (checked 2026-10-13):
  https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/
  https://developers.cloudflare.com/workers-ai/platform/pricing/

The schema takes only `prompt` (max 2,048 chars) and `steps` (max 8): no size, no seed.
The model returns a 1024x1024 JPEG, which is centre-cropped to 16:9 and resized. That
crop removes 44% of the picture, so prompts get a composition hint.

Published rate: 4.8 Neurons per 512x512 output tile plus 9.6 per step.
"""

from __future__ import annotations

import math

from vidforge.providers.image._cloudflare import CloudflareImageProvider

STEPS = 4
NEURONS_PER_TILE = 4.8
NEURONS_PER_STEP = 9.6


def neurons_for(width: int, height: int, steps: int = STEPS) -> float:
    tiles = math.ceil(width / 512) * math.ceil(height / 512)
    return round(tiles * NEURONS_PER_TILE + steps * NEURONS_PER_STEP, 2)


class CloudflareFluxSchnell(CloudflareImageProvider):
    name = "cloudflare_flux_schnell"
    model = "@cf/black-forest-labs/flux-1-schnell"
    prompt_hint = "wide composition, subject centred, empty space above and below"
    neurons_per_image = neurons_for(1024, 1024)

    def _request_kwargs(self, prompt: str, portrait: bool = False) -> dict:
        return {"json": {"prompt": prompt, "steps": STEPS}}

    def _neurons(self, width: int, height: int) -> float:
        return neurons_for(width, height)
