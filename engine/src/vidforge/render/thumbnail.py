"""Thumbnail overlay: a short title in a heavy font with an outline, on a 1280x720 image."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from vidforge.providers.image.util import fit_to

SIZE = (1280, 720)
MAX_LINES = 3
MARGIN = 56


def thumbnail_words(text: str, max_words: int = 6) -> str:
    """Thumbnails read best with a handful of words."""
    words = text.split()
    return " ".join(words[:max_words]) + ("…" if len(words) > max_words else "")


def _wrap(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines: list[str] = []
    for word in text.split():
        trial = f"{lines[-1]} {word}" if lines else word
        if lines and draw.textlength(trial, font=font) <= width:
            lines[-1] = trial
        else:
            lines.append(word)
    return lines


def layout(text: str, font_path: Path, width: int, height: int) -> tuple[ImageFont.FreeTypeFont, list[str]]:
    """The largest font size at which the text fits in MAX_LINES lines inside the box."""
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    for size in range(150, 39, -6):
        font = ImageFont.truetype(str(font_path), size)
        lines = _wrap(probe, text, font, width)
        line_h = size * 1.1
        if len(lines) <= MAX_LINES and all(probe.textlength(ln, font=font) <= width for ln in lines) \
                and len(lines) * line_h <= height:
            return font, lines
    font = ImageFont.truetype(str(font_path), 40)
    return font, _wrap(probe, text, font, width)[:MAX_LINES]


def render_thumbnail(base: Path, text: str, font_path: Path, out_path: Path, colour: str = "#FFFFFF") -> None:
    img = fit_to(Image.open(base).convert("RGB"), *SIZE)
    # A soft dark band on the left keeps the words readable on any picture.
    shade = Image.new("L", SIZE, 0)
    sd = ImageDraw.Draw(shade)
    for x in range(SIZE[0] // 2 + 160):
        sd.line([(x, 0), (x, SIZE[1])], fill=int(170 * max(0.0, 1 - x / (SIZE[0] / 2 + 160))))
    img = Image.composite(Image.new("RGB", SIZE, (0, 0, 0)), img, shade)

    draw = ImageDraw.Draw(img)
    box_w, box_h = int(SIZE[0] * 0.58), SIZE[1] - 2 * MARGIN
    font, lines = layout(text, font_path, box_w, box_h)
    line_h = int(font.size * 1.1)
    y = (SIZE[1] - line_h * len(lines)) // 2
    stroke = max(4, font.size // 12)
    for line in lines:
        draw.text((MARGIN, y), line, font=font, fill=colour, stroke_width=stroke, stroke_fill="#000000")
        y += line_h
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
