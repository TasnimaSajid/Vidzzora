"""Coloured placeholder images. The colour is derived from the prompt and seed, so
the same request always yields the same file."""

from __future__ import annotations

import hashlib
from pathlib import Path

from PIL import Image, ImageDraw

from vidforge.providers.base import ImageResult


class FakeImage:
    name = "fake_image"
    price_per_image_usd = 0.0
    prompt_hint = ""

    def generate(
        self,
        prompt: str,
        width: int,
        height: int,
        seed: int | None,
        reference_image: Path | None,
        out_path: Path,
    ) -> ImageResult:
        digest = hashlib.sha256(f"{prompt}|{seed}".encode()).digest()
        base = tuple(60 + b % 160 for b in digest[:3])
        img = Image.new("RGB", (width, height), base)
        # A diagonal band makes pan and zoom visible in test renders.
        draw = ImageDraw.Draw(img)
        accent = tuple(255 - c for c in base)
        draw.polygon([(0, height), (width // 3, 0), (width // 2, 0), (width // 6, height)], fill=accent)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        img.save(out_path, "PNG")
        return ImageResult(out_path, width, height, 0.0, f"fake-{digest[:6].hex()}")
