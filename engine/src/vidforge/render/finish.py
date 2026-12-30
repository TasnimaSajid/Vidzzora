"""Finishing passes applied to a picture right after the image model returns it, so the
review page, the thumbnails and the video all show the same look.

`storybook` keeps the drawing exactly as the model made it and only corrects what the free
models get wrong: a dim picture is lifted to daylight, and the colours are made a little
richer. Earlier recipes redrew the outlines and flattened the fills here; on the clean
illustrations the storybook prompt gets back, that smudged faces and walls, so it is gone.
Crispness is the upscale stage's job (see render/upscale.py). Pure Pillow and NumPy; well
under a second per 1080p picture.
"""

from __future__ import annotations

import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance

from vidforge.render.stickman import draw_stickmen

FINISHES = ("none", "storybook")
FINISH_RECIPE = 6  # bump when a finish changes, so cached pictures are made again

SATURATION = 1.15
CONTRAST = 1.04
# The free models often hand back a dim picture. A gamma curve lifts a picture whose mean
# luminance (0..1) is below TARGET_LUMA up towards it; MIN_GAMMA bounds the lift so a night
# scene stays a night scene instead of turning grey.
TARGET_LUMA = 0.46
MIN_GAMMA = 0.55
# A scene that asks for night, moonlight, candlelight or dusk is meant to be dim: it gets a
# gentler lift so it stays a warm low-light picture instead of turning grey-blue.
LOW_LIGHT_TARGET_LUMA = 0.30
LOW_LIGHT_MIN_GAMMA = 0.75
LOW_LIGHT = re.compile(
    r"\b(night|nighttime|midnight|moon|moonlight|moonlit|candle|candles|candlelight|candlelit|"
    r"lantern|lanternlight|firelight|fireside|starlight|starlit|starry|twilight|dusk|nightfall)\b",
    re.IGNORECASE,
)


def is_low_light(prompt: str) -> bool:
    """True when the prompt asks for a dim scene (night, candle, moon, twilight, dusk)."""
    return bool(LOW_LIGHT.search(prompt or ""))


def lift(img: Image.Image, low_light: bool = False) -> Image.Image:
    """Brighten a dim picture towards daylight with one gamma curve; leave a bright one alone.
    A low-light scene is lifted less, towards a darker target."""
    target, floor = (LOW_LIGHT_TARGET_LUMA, LOW_LIGHT_MIN_GAMMA) if low_light else (TARGET_LUMA, MIN_GAMMA)
    mean = float(np.asarray(img.convert("L"), dtype=np.float32).mean()) / 255.0
    if mean >= target or mean < 0.01:
        return img
    gamma = max(floor, float(np.log(target) / np.log(mean)))
    lut = [round(255 * (i / 255) ** gamma) for i in range(256)]
    return img.point(lut * 3)


def storybook(img: Image.Image, low_light: bool = False) -> Image.Image:
    """Daylight brightness and slightly richer colour; the drawing itself is left as it is."""
    img = lift(img.convert("RGB"), low_light)
    img = ImageEnhance.Color(img).enhance(SATURATION)
    return ImageEnhance.Contrast(img).enhance(CONTRAST)


def finish_key(finish: str) -> tuple[str | int, ...]:
    """Cache-key parts for a finish: nothing for "none", so pictures made before finishes
    existed stay fresh; the finish name and recipe number otherwise."""
    return () if finish == "none" else (finish, FINISH_RECIPE)


def apply_finish(path: Path, finish: str, prompt: str = "", figures: str = "") -> None:
    """Rewrite the picture at `path` with the named finish; "none" leaves it alone. The prompt
    tells a night or candlelit scene apart, which is lifted less.
    `figures` (a stickman brand's figure phrases) are drawn on top after the finish."""
    if finish not in FINISHES:
        raise ValueError(f"unknown image finish {finish!r}; choose from {', '.join(FINISHES)}")
    if finish == "none" and not figures:
        return
    with Image.open(path) as img:
        img.load()
        done = img.convert("RGB") if finish == "none" else storybook(img, is_low_light(prompt))
    done = draw_stickmen(done, figures)
    done.save(path, "PNG")
