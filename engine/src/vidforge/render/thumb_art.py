"""Pictures behind the thumbnail words of code-drawn videos.

A finished slide makes a poor background: it carries its own heading, and the thumbnail
words land on top of it. These pictures hold no words on the left, where the title goes,
and every option shows something else, so there is a real choice.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from vidforge.render import slides as sl

THUMB_ART_RECIPE = 1
ART_LEFT = 0.63  # the words end before this share of the width
PINK, GREEN = (244, 114, 182), (74, 222, 128)

# Lengths of the pieces on each line, as shares of the panel: code seen from afar.
_CODE_SHAPE = (
    (0.00, (0.16, 0.30)), (0.08, (0.22, 0.12, 0.20)), (0.08, (0.12, 0.34)), (0.16, (0.28, 0.16)),
    (0.16, (0.14, 0.18, 0.22)), (0.08, (0.10,)), (0.08, (0.30, 0.14)), (0.00, (0.08,)),
)


def _glow(img: Image.Image, colour: tuple[int, int, int]) -> Image.Image:
    """A soft light behind the art. Blurred at quarter size, like the slide background."""
    w, h = img.size
    q = (w // 4, h // 4)
    light = Image.new("RGB", q, (0, 0, 0))
    r = q[1] * 0.42
    cx, cy = q[0] * 0.80, q[1] * 0.5
    ImageDraw.Draw(light).ellipse([cx - r, cy - r, cx + r, cy + r], fill=sl.mix((0, 0, 0), colour, 0.42))
    light = light.filter(ImageFilter.GaussianBlur(q[1] / 6)).resize((w, h), Image.Resampling.BILINEAR)
    return ImageChops.add(img, light)


def _window(draw: ImageDraw.ImageDraw, box: tuple[float, float, float, float]) -> float:
    """An empty editor window. Returns where its content starts."""
    x0, y0, x1, y1 = box
    bar = (y1 - y0) * 0.11
    draw.rounded_rectangle(box, radius=22, fill=sl.PANEL, outline=sl.PANEL_EDGE, width=3)
    draw.rounded_rectangle([x0, y0, x1, y0 + bar], radius=22, fill=sl.BAR, corners=(True, True, False, False))
    for i, colour in enumerate(((255, 95, 86), (255, 189, 46), (39, 201, 63))):
        cx, cy, r = x0 + 34 + i * 32, y0 + bar / 2, 9
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=colour)
    return y0 + bar


def _code(img: Image.Image, code: str, fonts: sl.Fonts) -> None:
    """The editor, running off the right edge: the video's own code, or its shape when it has none."""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    x0, y0, x1, y1 = w * ART_LEFT + 14, h * 0.13, w * 1.05, h * 0.87
    top = _window(draw, (x0, y0, x1, y1)) + 26
    lines = [ln for ln in code.splitlines() if ln.strip()][:9]
    row = (y1 - top - 20) / max(8, len(lines))
    if lines:
        font = fonts.get(sl.MONO, row * 0.52)
        for i, line in enumerate(lines):
            x = x0 + 30
            for kind, piece in sl.tokenize(line):
                draw.text((x, top + i * row), piece, font=font, fill=sl.CODE_COLOURS.get(kind, sl.TEXT))
                x += font.getlength(piece)
        return
    colours = (sl.CYAN, PINK, sl.YELLOW, GREEN)
    span = x1 - x0 - 30
    for i, (indent, pieces) in enumerate(_CODE_SHAPE):
        x = x0 + 34 + indent * span
        for j, share in enumerate(pieces):
            draw.rounded_rectangle([x, top + i * row, x + share * span, top + i * row + row * 0.42],
                                   radius=row * 0.21, fill=colours[(i + j * 2) % 4])
            x += share * span + 14


def _terminal(img: Image.Image, code: str, fonts: sl.Fonts) -> None:
    """A big command prompt, drawn as shapes."""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    x0, y0, x1, y1 = w * ART_LEFT + 24, h * 0.22, w * 0.965, h * 0.78
    top = _window(draw, (x0, y0, x1, y1))
    cy, r = (top + y1) / 2, (y1 - top) * 0.24
    cx = x0 + (x1 - x0) * 0.24
    draw.line([(cx, cy - r), (cx + r, cy), (cx, cy + r)], fill=GREEN, width=30, joint="curve")
    for px, py in ((cx, cy - r), (cx, cy + r)):
        draw.ellipse([px - 15, py - 15, px + 15, py + 15], fill=GREEN)
    draw.rounded_rectangle([cx + r * 1.7, cy + r - 15, cx + r * 3.3, cy + r + 15], radius=8, fill=sl.TEXT)


def _nodes(img: Image.Image, code: str, fonts: sl.Fonts) -> None:
    """Connected dots: how things hang together."""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    points = [(0.70, 0.50, 40, sl.CYAN), (0.82, 0.24, 52, PINK), (0.83, 0.55, 64, sl.YELLOW),
              (0.81, 0.83, 40, GREEN), (0.94, 0.38, 36, sl.CYAN), (0.94, 0.72, 46, PINK)]
    spots = [(px * w, py * h, r, c) for px, py, r, c in points]
    for a, b in ((0, 1), (0, 2), (0, 3), (1, 4), (2, 4), (2, 5), (3, 5), (1, 2)):
        draw.line([spots[a][:2], spots[b][:2]], fill=sl.mix(sl.PANEL_EDGE, sl.TEXT, 0.35), width=8)
    for x, y, r, colour in spots:
        draw.ellipse([x - r, y - r, x + r, y + r], fill=sl.PANEL, outline=colour, width=10)
        draw.ellipse([x - r * 0.4, y - r * 0.4, x + r * 0.4, y + r * 0.4], fill=colour)


def _bars(img: Image.Image, code: str, fonts: sl.Fonts) -> None:
    """Values being put in order."""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    left, floor = w * ART_LEFT + 24, h * 0.84
    step = (w * 0.965 - left) / 6
    for i, share in enumerate((0.30, 0.52, 0.40, 0.76, 0.62, 1.0)):
        colour = sl.YELLOW if i in (2, 3) else sl.CYAN
        x = left + i * step
        draw.rounded_rectangle([x, floor - share * h * 0.66, x + step * 0.74, floor], radius=12, fill=colour)


def _blocks(img: Image.Image, code: str, fonts: sl.Fonts) -> None:
    """A pile of blocks, the top one on its way."""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    x0, x1, tall = w * ART_LEFT + 60, w * 0.93, h * 0.135
    for i, colour in enumerate((sl.CYAN, PINK, sl.YELLOW, GREEN)):
        y = h * 0.86 - (i + 1) * (tall + 12) - (42 if i == 3 else 0)
        shift = 34 if i == 3 else 0
        draw.rounded_rectangle([x0 + shift, y, x1 + shift, y + tall], radius=18,
                               fill=sl.mix(sl.PANEL, colour, 0.30), outline=colour, width=8)


ART: dict[str, tuple[Callable[[Image.Image, str, sl.Fonts], None], tuple[int, int, int]]] = {
    "code": (_code, sl.CYAN),
    "bars": (_bars, sl.YELLOW),
    "nodes": (_nodes, PINK),
    "blocks": (_blocks, sl.CYAN),
    "terminal": (_terminal, GREEN),
}
# The art that says the same as a kind of slide.
ART_FOR_KIND = {"code": "code", "sort": "bars", "search": "bars", "array": "bars", "flow": "nodes",
                "stack": "blocks", "queue": "blocks"}


def choose(kinds: list[str], count: int) -> list[str]:
    """`count` different pictures: what the video shows first, then the general ones."""
    wanted = [ART_FOR_KIND[k] for k in kinds if k in ART_FOR_KIND]
    order = list(dict.fromkeys([*wanted, "code", "terminal", "nodes", "bars", "blocks"]))
    return [order[i % len(order)] for i in range(count)]


def draw(name: str, code: str, size: tuple[int, int], fonts_dir: Path, out: Path) -> None:
    paint, light = ART[name]
    img = _glow(sl.background(size).copy(), light)
    paint(img, code, sl.Fonts(fonts_dir))
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, "PNG")
