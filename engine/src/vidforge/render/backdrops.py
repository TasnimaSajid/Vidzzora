"""The background of the drawn slides (render/slides.py): one design in ten colourings.

The design never changes: a dark gradient, a faint dot grid, a soft glow top left and another
bottom right. Only the colours differ from video to video. A video keeps its colours from start
to end; the pipeline picks them (pipeline/slides.py), never the user.

Every colouring is dark, because light text, code and coloured boxes sit on top.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from PIL import Image, ImageChops, ImageDraw, ImageFilter

RGB = tuple[int, int, int]


@dataclass(frozen=True)
class Backdrop:
    top: RGB
    bottom: RGB
    dots: RGB
    glow_left: RGB  # top left
    glow_right: RGB  # bottom right


BACKDROPS: dict[str, Backdrop] = {
    "blue-purple": Backdrop((9, 13, 27), (18, 23, 48), (30, 38, 68), (10, 60, 80), (60, 18, 70)),
    "teal-green": Backdrop((6, 18, 22), (11, 33, 36), (22, 54, 58), (8, 66, 74), (14, 66, 34)),
    "red-orange": Backdrop((23, 10, 14), (42, 19, 23), (66, 36, 40), (82, 18, 34), (84, 40, 10)),
    "purple-pink": Backdrop((19, 10, 29), (35, 18, 50), (56, 36, 74), (54, 24, 88), (86, 16, 56)),
    "blue-teal": Backdrop((7, 15, 31), (12, 28, 53), (26, 47, 78), (14, 44, 92), (8, 66, 66)),
    "gold-brown": Backdrop((22, 16, 9), (39, 29, 16), (62, 50, 32), (78, 54, 10), (72, 30, 14)),
    "green-blue": Backdrop((8, 20, 15), (14, 36, 28), (28, 58, 48), (14, 68, 36), (12, 44, 82)),
    "pink-blue": Backdrop((25, 10, 21), (41, 18, 38), (64, 36, 60), (84, 18, 60), (24, 36, 90)),
    "indigo-violet": Backdrop((12, 10, 32), (22, 19, 56), (40, 36, 82), (28, 32, 94), (62, 24, 92)),
    "grey-blue": Backdrop((14, 16, 20), (27, 31, 39), (46, 51, 62), (34, 50, 68), (48, 42, 62)),
}
DEFAULT = "blue-purple"


@lru_cache(maxsize=4)
def draw_backdrop(size: tuple[int, int], name: str = DEFAULT) -> Image.Image:
    """The background in the colouring `name`. Drawn once per size and colouring."""
    b = BACKDROPS.get(name) or BACKDROPS[DEFAULT]
    w, h = size
    ramp = Image.linear_gradient("L").resize(size)
    img = Image.merge("RGB", [ramp.point(lambda v, a=a, z=z: a + (z - a) * v / 255) for a, z in zip(b.top, b.bottom)])
    draw = ImageDraw.Draw(img)
    step = round(min(w, h) / 18)
    dot = max(1, round(min(w, h) / 600))
    for y in range(step // 2, h, step):
        for x in range(step // 2, w, step):
            draw.ellipse([x - dot, y - dot, x + dot, y + dot], fill=b.dots)
    # Glows at quarter size, blurred, then scaled up.
    q = (max(1, w // 4), max(1, h // 4))
    glow = Image.new("RGB", q, (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = min(q) * 0.55
    gd.ellipse([-r * 0.6, -r * 0.6, r * 1.0, r * 1.0], fill=b.glow_left)
    gd.ellipse([q[0] - r * 1.0, q[1] - r * 0.9, q[0] + r * 0.6, q[1] + r * 0.7], fill=b.glow_right)
    glow = glow.filter(ImageFilter.GaussianBlur(min(q) / 5)).resize(size, Image.Resampling.BILINEAR)
    return ImageChops.add(img, glow)
