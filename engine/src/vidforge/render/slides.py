"""Animated slides for code explainer videos, drawn frame by frame on this machine.

No image model is involved. A scene's `visual_source` holds a small JSON slide spec (or
plain code), and this module turns it into an animation timed to the scene's narration:

- code    an editor panel; a highlight bar moves to the lines being explained and the
          active lines are underlined, while the rest dim
- sort    boxes holding numbers, compared and swapped step by step (bubble, selection,
          insertion), beside the algorithm's code with the running line highlighted
- search  binary or linear search over boxes, with lo / mid / hi pointers
- array   boxes driven by explicit steps (compare, swap, mark, set, pointer, range, found)
- flow    boxes joined by arrows, appearing one at a time
- stack   push and pop on a stack; `queue` enqueue and dequeue on a queue
- points  a heading and bullet points revealed one by one
- title   one big line with a subtitle
- trick   one tip: its number and name, a keyboard shortcut or a short snippet, and a few
          boxes that appear one at a time

Behind them is one background design in one of ten colourings (render/backdrops.py), the same
for the whole video.

Steps are spread over the spoken part of the scene. A step may carry a `cue`: a few words
quoted from the narration; the step then starts when the voice reaches those words
(estimated from the word position, since the voice is spoken at an even pace).

Frames are piped to FFmpeg as raw RGB. Frames whose drawn state did not change are reused,
so a held slide costs almost nothing to draw.
"""

from __future__ import annotations

import json
import math
import re
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from vidforge.config import FPS
from vidforge.render.backdrops import DEFAULT as DEFAULT_BACKDROP
from vidforge.render.backdrops import draw_backdrop as background
from vidforge.render.cards import clean_code, tokenize
from vidforge.render.narration_slide import slide_from_narration

SLIDES_RECIPE = 6  # bump when the drawing changes, to invalidate cached clips and stills
KINDS = ("code", "sort", "search", "array", "flow", "stack", "queue", "points", "title", "trick")
MAX_VALUES = 10
MAX_NODES = 8
MAX_POINTS = 6
MAX_BOXES = 4
MAX_KEYS = 6
MAX_SNIPPET_LINES = 6

MONO = "JetBrainsMono-Regular.ttf"
MONO_BOLD = "JetBrainsMono-Bold.ttf"
SANS = "Montserrat-Bold.ttf"
SANS_BLACK = "Montserrat-Black.ttf"

PANEL = (19, 26, 46)
PANEL_EDGE = (44, 56, 94)
BAR = (28, 37, 64)
TEXT = (232, 236, 247)
MUTED = (125, 138, 170)
CYAN = (64, 224, 255)
MAGENTA = (255, 92, 220)
YELLOW = (255, 200, 70)
GREEN = (70, 222, 140)
RED = (255, 110, 110)
CODE_COLOURS = {
    "comment": (125, 138, 170),
    "string": (215, 255, 58),
    "number": (255, 193, 74),
    "keyword": (120, 160, 255),
    "call": (95, 224, 160),
}

INTRO_S = 0.45  # everything fades in at the start of a scene
MOVE_S = 0.45  # longest time one step's movement takes


class SlideError(ValueError):
    """The slide spec cannot be used."""


# ---------------------------------------------------------------- small helpers


def clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if x < lo else hi if x > hi else x


def ease(x: float) -> float:
    x = clamp(x)
    return 4 * x * x * x if x < 0.5 else 1 - (-2 * x + 2) ** 3 / 2


def mix(a: tuple, b: tuple, f: float) -> tuple:
    f = clamp(f)
    return tuple(round(p + (q - p) * f) for p, q in zip(a, b))


@contextmanager
def fading(img: Image.Image, appear: float) -> Iterator[ImageDraw.ImageDraw]:
    """Draw something that is only `appear` (0 to 1) there yet. It is blended into the picture, so
    it fades from whatever colours are really behind it."""
    if appear >= 1:
        yield ImageDraw.Draw(img)
        return
    layer = img.copy()
    yield ImageDraw.Draw(layer)
    img.paste(Image.blend(img, layer, clamp(appear)))


@lru_cache(maxsize=256)
def _font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, max(8, size))


@dataclass
class Fonts:
    folder: Path

    def get(self, name: str, size: float) -> ImageFont.FreeTypeFont:
        return _font(str(self.folder / name), round(size))


def content_box(size: tuple[int, int]) -> tuple[int, int, int, int]:
    """Where slides draw: clear of the burned-in captions at the bottom."""
    w, h = size
    if w >= h:
        return round(w * 0.045), round(h * 0.06), round(w * 0.955), round(h * 0.80)
    return round(w * 0.06), round(h * 0.08), round(w * 0.94), round(h * 0.70)


# ---------------------------------------------------------------- timing


_WORD = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")


def words_of(text: str) -> list[str]:
    return _WORD.findall(text.lower())


def find_cue(cue: str, narration: list[str], start: int = 0) -> int | None:
    """Word index where `cue` begins in the narration, searching from `start`."""
    want = words_of(cue)
    if not want:
        return None
    for i in range(start, len(narration) - len(want) + 1):
        if narration[i:i + len(want)] == want:
            return i
    # A loose match on the first two words, for small rewordings.
    head = want[:2]
    for i in range(start, len(narration) - len(head) + 1):
        if narration[i:i + len(head)] == head:
            return i
    return None


def schedule(
    weights: list[float], cues: list[str | None], narration: str, audio_s: float, lead: float = 0.5
) -> list[float]:
    """Start time of each step. Steps with a cue found in the narration start as the voice
    reaches it; the others share the time between anchors in proportion to their weight."""
    n = len(weights)
    if n == 0:
        return []
    end = max(lead + 0.4 * n ** 0.5, audio_s * 0.93)
    words = words_of(narration)
    anchors: dict[int, float] = {0: min(lead, end * 0.2)}
    last_word = 0
    for i, cue in enumerate(cues):
        if not cue or not words:
            continue
        at = find_cue(cue, words, last_word)
        if at is None:
            continue
        last_word = at + 1
        # The voice is roughly even, so word position maps to time; start a touch early.
        t = max(0.0, audio_s * at / len(words) - 0.12)
        prev_i = max(k for k in anchors if k <= i) if i not in anchors else None
        if i == 0 or (prev_i is not None and t > anchors[prev_i] + 0.15 * (i - prev_i)):
            anchors[i] = t
    anchors[n] = max(end, max(anchors.values()) + 0.3)
    keys = sorted(anchors)
    starts = [0.0] * n
    for a, b in zip(keys, keys[1:]):
        span = anchors[b] - anchors[a]
        total = sum(weights[a:b]) or 1.0
        t = anchors[a]
        for i in range(a, b):
            starts[i] = t
            t += span * weights[i] / total
    return starts


def progress(starts: list[float], t: float, end: float) -> tuple[int, float]:
    """(index of the step under way, how far its movement is, 0..1). -1 before the first."""
    k = -1
    for i, s in enumerate(starts):
        if t >= s:
            k = i
        else:
            break
    if k < 0:
        return -1, 0.0
    nxt = starts[k + 1] if k + 1 < len(starts) else end
    move = max(0.12, min(MOVE_S, (nxt - starts[k]) * 0.85))
    return k, clamp((t - starts[k]) / move)


# ---------------------------------------------------------------- spec parsing


def parse_spec(visual: str, source: str | None, title: str | None = None, topic: str = "", narration: str = "") -> dict:
    """The slide spec for a scene. JSON in visual_source wins; plain code becomes a code
    slide; a diagram written as "A -> B -> C" becomes a flow. A scene without a usable slide gets
    one made from its `narration`; with no narration given it is a title slide."""
    raw = (source or "").strip()
    if raw.startswith("{"):
        try:
            spec = json.loads(raw)
        except json.JSONDecodeError:
            spec = None
        if isinstance(spec, dict) and spec.get("kind") in KINDS:
            if title and not spec.get("title") and spec["kind"] not in ("code", "title"):
                spec["title"] = title
            return spec
        if isinstance(spec, dict) and isinstance(spec.get("code"), str):
            return {"kind": "code", **{k: v for k, v in spec.items() if k != "kind"}}
        if raw.startswith('{"'):  # broken or unknown JSON is never shown as code
            raw = ""
    if raw and visual == "code":
        return {"kind": "code", "code": raw, "title": title}
    if raw and ("->" in raw or "→" in raw):
        nodes = [p.strip() for p in re.split(r"->|→", raw) if p.strip()]
        return {"kind": "flow", "nodes": nodes, "title": title}
    if raw and "\n" in raw:
        return {"kind": "points", "title": title or "", "points": [ln.strip("-* \t") for ln in raw.splitlines() if ln.strip()]}
    made = slide_from_narration(narration, title) if narration.strip() else None
    # A topic picked from a numbered list ("1. VS Code tricks") is shown without its number.
    return made or {"kind": "title", "text": title or raw or re.sub(r"^\d+[.)]\s+", "", topic), "subtitle": ""}


# ---------------------------------------------------------------- code panel


@dataclass
class CodeLayout:
    x: int
    y: int
    w: int
    h: int
    pad: int
    bar_h: int
    line_h: int
    char_w: float
    gutter: int
    font: ImageFont.FreeTypeFont
    num_font: ImageFont.FreeTypeFont
    radius: int


def layout_code(lines: list[str], box: tuple[int, int, int, int], fonts: Fonts, scale: float,
                max_font: float = 46) -> CodeLayout:
    x0, y0, x1, y1 = box
    longest = max((len(ln) for ln in lines), default=1) or 1
    digits = len(str(len(lines)))
    bar_h = round(54 * scale)
    pad = round(30 * scale)
    for size in range(round(max_font * scale), 13, -1):
        font = fonts.get(MONO, size)
        char_w = font.getlength("M")
        line_h = round(size * 1.4)
        gutter = round(char_w * (digits + 2))
        w = gutter + char_w * longest + 2 * pad
        h = bar_h + 2 * pad + line_h * len(lines)
        if w <= x1 - x0 and h <= y1 - y0:
            break
    w = round(min(x1 - x0, max(w, (x1 - x0) * 0.6)))
    x = x0 + ((x1 - x0) - w) // 2
    y = y0 + ((y1 - y0) - h) // 2
    return CodeLayout(x, y, w, h, pad, bar_h, line_h, char_w, gutter, font,
                      fonts.get(MONO, size * 0.8), round(bar_h * 0.4))


def paint_code(
    draw: ImageDraw.ImageDraw,
    lay: CodeLayout,
    lines: list[str],
    bar: tuple[float, float] | None,
    active: set[int],
    dim: float,
    underline: float,
    label: str = "",
    fonts: Fonts | None = None,
) -> None:
    """The editor panel. `bar` is the highlighted span in line units (first, last + 1);
    `active` holds 0-based lines that are drawn bright and underlined."""
    x, y, w, h = lay.x, lay.y, lay.w, lay.h
    draw.rounded_rectangle([x, y, x + w, y + h], radius=lay.radius, fill=PANEL, outline=PANEL_EDGE, width=2)
    draw.rounded_rectangle([x, y, x + w, y + lay.bar_h], radius=lay.radius, fill=BAR,
                           corners=(True, True, False, False))
    dot = lay.bar_h * 0.15
    for i, colour in enumerate(((255, 95, 86), (255, 189, 46), (39, 201, 63))):
        cx = x + lay.pad + i * dot * 3.3
        draw.ellipse([cx - dot, y + lay.bar_h / 2 - dot, cx + dot, y + lay.bar_h / 2 + dot], fill=colour)
    if label and fonts is not None:
        f = fonts.get(MONO, lay.bar_h * 0.38)
        draw.text((x + w / 2, y + lay.bar_h / 2), label, font=f, fill=MUTED, anchor="mm")

    top = y + lay.bar_h + lay.pad
    if bar is not None:
        a, b = bar
        hy0 = top + a * lay.line_h - lay.line_h * 0.08
        hy1 = top + b * lay.line_h + lay.line_h * 0.02
        draw.rounded_rectangle([x + 6, hy0, x + w - 6, hy1], radius=round(lay.line_h * 0.2),
                               fill=mix(PANEL, CYAN, 0.16))
        draw.rectangle([x + 6, hy0, x + 6 + max(3, lay.line_h // 9), hy1], fill=CYAN)

    text_x = x + lay.pad + lay.gutter
    max_chars = int((w - 2 * lay.pad - lay.gutter) // lay.char_w)
    for i, line in enumerate(lines):
        ly = top + i * lay.line_h
        on = i in active
        fade = 0.0 if on or not active else dim
        num_colour = mix(CYAN if on else MUTED, PANEL, fade * 0.6)
        draw.text((x + lay.pad + lay.gutter - lay.char_w * 1.2, ly + lay.line_h * 0.12), str(i + 1),
                  font=lay.num_font, fill=num_colour, anchor="ra")
        cx, used = text_x, 0
        for kind, piece in tokenize(line):
            piece = piece[: max(0, max_chars - used)]
            if not piece:
                break
            colour = CODE_COLOURS.get(kind, TEXT)
            draw.text((cx, ly), piece, font=lay.font, fill=mix(colour, PANEL, fade * 0.62))
            cx += lay.font.getlength(piece)
            used += len(piece)
        if on and underline > 0 and line.strip():
            indent = len(line) - len(line.lstrip())
            ux0 = text_x + indent * lay.char_w
            ux1 = text_x + min(len(line), max_chars) * lay.char_w
            uy = ly + lay.line_h * 0.80
            thick = max(2, round(lay.line_h * 0.07))
            draw.rectangle([ux0, uy, ux0 + (ux1 - ux0) * underline, uy + thick], fill=YELLOW)


def text_fit(draw: ImageDraw.ImageDraw, text: str, fonts: Fonts, name: str, size: float, width: float,
             min_size: float = 16) -> ImageFont.FreeTypeFont:
    s = size
    while s > min_size and draw.textlength(text, font=fonts.get(name, s)) > width:
        s -= 2
    return fonts.get(name, s)


def wrap(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, width: float) -> list[str]:
    out: list[str] = []
    for word in str(text).split():
        trial = f"{out[-1]} {word}" if out else word
        if out and draw.textlength(trial, font=font) <= width:
            out[-1] = trial
        else:
            out.append(word)
    return out or [""]


def paint_title(draw: ImageDraw.ImageDraw, text: str, box: tuple[int, int, int, int], fonts: Fonts,
                scale: float, grow: float = 1.0) -> int:
    """A heading top-left with a short accent line under it. Returns the y below it."""
    if not text:
        return box[1]
    x0, y0, x1, _ = box
    font = text_fit(draw, text, fonts, SANS_BLACK, 50 * scale, x1 - x0)
    draw.text((x0, y0), text, font=font, fill=TEXT)
    bottom = y0 + font.size * 1.18
    draw.rectangle([x0, bottom, x0 + round(110 * scale * grow), bottom + round(6 * scale)], fill=CYAN)
    return round(bottom + 34 * scale)


# ---------------------------------------------------------------- slides


class Slide:
    """One scene's animation. `state(t)` is cheap and hashable; `paint(state)` draws it."""

    def __init__(self, spec: dict, size: tuple[int, int], fonts: Fonts, narration: str, audio_s: float,
                 duration_s: float, backdrop: str = DEFAULT_BACKDROP):
        self.spec = spec
        self.backdrop = backdrop
        self.size = size
        self.fonts = fonts
        self.narration = narration
        self.audio_s = max(0.5, audio_s)
        self.duration_s = max(duration_s, self.audio_s)
        self.scale = min(size) / 1080
        self.portrait = size[0] < size[1]
        self.box = content_box(size)
        self.title = str(spec.get("title") or "").strip()[:70]

    def state(self, t: float):  # pragma: no cover - every slide overrides it
        raise NotImplementedError

    def paint(self, state) -> Image.Image:  # pragma: no cover
        raise NotImplementedError

    def frame(self, t: float) -> Image.Image:
        return self.paint(self.state(t))

    def canvas(self) -> tuple[Image.Image, ImageDraw.ImageDraw]:
        img = background(self.size, self.backdrop).copy()
        return img, ImageDraw.Draw(img)

    def body_box(self, draw: ImageDraw.ImageDraw) -> tuple[int, int, int, int]:
        x0, y0, x1, y1 = self.box
        below = paint_title(draw, self.title, self.box, self.fonts, self.scale)
        return x0, below, x1, y1


class TitleSlide(Slide):
    def state(self, t):
        return (round(ease(t / 1.2), 3),)

    def paint(self, state):
        (grow,) = state
        img, draw = self.canvas()
        x0, y0, x1, y1 = self.box
        text = str(self.spec.get("text") or self.title or "")[:90]
        sub = str(self.spec.get("subtitle") or "")[:120]
        width = (x1 - x0) * 0.9
        font = text_fit(draw, text, self.fonts, SANS_BLACK, 104 * self.scale, width * 1.6, 40 * self.scale)
        lines = wrap(draw, text, font, width)[:3]
        line_h = font.size * 1.15
        sub_font = self.fonts.get(SANS, 40 * self.scale)
        sub_lines = wrap(draw, sub, sub_font, width)[:2] if sub else []
        total = line_h * len(lines) + (40 * self.scale + sub_font.size * 1.3 * len(sub_lines))
        y = (y0 + y1) / 2 - total / 2
        cx = (x0 + x1) / 2
        for ln in lines:
            draw.text((cx, y), ln, font=font, fill=TEXT, anchor="ma")
            y += line_h
        bar_w = 260 * self.scale * grow
        draw.rectangle([cx - bar_w / 2, y + 8 * self.scale, cx + bar_w / 2, y + 16 * self.scale], fill=CYAN)
        y += 40 * self.scale
        for ln in sub_lines:
            draw.text((cx, y), ln, font=sub_font, fill=MUTED, anchor="ma")
            y += sub_font.size * 1.3
        return img


class PointsSlide(Slide):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        pts = self.spec.get("points") or []
        self.points = [(p.get("text", "") if isinstance(p, dict) else str(p)).strip()[:110] for p in pts][:MAX_POINTS]
        cues = [p.get("cue") if isinstance(p, dict) else None for p in pts][:MAX_POINTS]
        self.starts = schedule([1.0] * len(self.points), cues, self.narration, self.audio_s)

    def state(self, t):
        k, f = progress(self.starts, t, self.duration_s)
        return k, round(ease(f), 3)

    def paint(self, state):
        k, f = state
        img, draw = self.canvas()
        x0, y0, x1, y1 = self.body_box(draw)
        if not self.points:
            return img
        size = 46 * self.scale
        font = self.fonts.get(SANS, size)
        gap = size * 0.9
        wrapped = [wrap(draw, p, font, (x1 - x0) * 0.86) for p in self.points]
        heights = [len(w) * size * 1.25 for w in wrapped]
        while sum(heights) + gap * (len(heights) - 1) > (y1 - y0) and size > 24 * self.scale:
            size -= 2
            font = self.fonts.get(SANS, size)
            gap = size * 0.9
            wrapped = [wrap(draw, p, font, (x1 - x0) * 0.86) for p in self.points]
            heights = [len(w) * size * 1.25 for w in wrapped]
        total = sum(heights) + gap * (len(heights) - 1)
        y = y0 + 10 * self.scale + max(0.0, (y1 - y0 - total) * 0.35)
        for i, lines in enumerate(wrapped):
            if i > k:
                break
            appear = f if i == k else 1.0
            current = i == k
            colour = TEXT if current else mix(TEXT, MUTED, 0.45)
            dx = (1 - appear) * 40 * self.scale
            r = size * 0.22
            cy = y + size * 0.62
            bx = x0 + r + dx
            with fading(img, appear) as d:
                d.ellipse([bx - r, cy - r, bx + r, cy + r], fill=CYAN if current else MUTED)
                ty = y
                for ln in lines:
                    d.text((x0 + size * 1.1 + dx, ty), ln, font=font, fill=colour)
                    ty += size * 1.25
            y += heights[i] + gap
        return img


def code_steps(spec: dict) -> tuple[list[str], list[dict]]:
    """The code's lines and the highlight steps of a code slide (walked automatically when
    the spec gives none)."""
    lines = clean_code(str(spec.get("code") or ""))
    out: list[dict] = []
    steps = spec.get("steps")
    if isinstance(steps, list):
        for s in steps:
            if not isinstance(s, dict):
                continue
            ls = s.get("lines", s.get("line"))
            ls = [ls] if isinstance(ls, int) else ls
            ls = _line_range(ls, len(lines))
            if ls:
                out.append({"lines": ls, "cue": s.get("cue"), "note": str(s.get("note") or "")[:80]})
    return lines, out or auto_steps(lines)


class CodeSlide(Slide):
    """An editor panel. When the scene before showed the same code (`_from`: its last
    highlighted lines), the panel is already there and the highlight carries on from where
    it was, so a walkthrough over several scenes reads as one continuous shot."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.lines, self.steps = code_steps(self.spec)
        start = _line_range(self.spec.get("_from"), len(self.lines))
        self.from_lines = start or None
        self.continues = self.from_lines is not None
        self.starts = schedule([1.0] * len(self.steps), [s["cue"] for s in self.steps], self.narration, self.audio_s)
        self._lay = None

    def state(self, t):
        k, f = progress(self.starts, t, self.duration_s)
        if k < 0:
            if self.from_lines:
                return (-1, (min(self.from_lines) - 1.0, float(max(self.from_lines))), 1.0, 0.0, "")
            return (-1, None, 0.0, 0.0, "")
        cur = self.steps[k]["lines"]
        a, b = min(cur) - 1, max(cur)
        prev = self.steps[k - 1]["lines"] if k > 0 else self.from_lines
        if prev:
            pa, pb = min(prev) - 1, max(prev)
            e = ease(f)
            a, b = pa + (a - pa) * e, pb + (b - pb) * e
            dim = 1.0
        else:
            dim = ease(f)
        under = ease(clamp(f * 1.4 - 0.25))
        return (k, (round(a, 3), round(b, 3)), round(dim, 3), round(under, 3), self.steps[k]["note"])

    def paint(self, state):
        k, bar, dim, under, note = state
        img, draw = self.canvas()
        x0, y0, x1, y1 = self.body_box(draw)
        # Room for a note is always kept, so the panel sits in the same place in every scene.
        note_h = round(80 * self.scale)
        lay = layout_code(self.lines, (x0, y0, x1, y1 - note_h), self.fonts, self.scale)
        shown = self.steps[k]["lines"] if k >= 0 else (self.from_lines or [])
        active = {i - 1 for i in shown}
        paint_code(draw, lay, self.lines, bar, active, dim, under, str(self.spec.get("file") or ""), self.fonts)
        if note:
            paint_note(img, note, (lay.x + lay.w / 2, lay.y + lay.h + 22 * self.scale), self.fonts, self.scale, under)
        return img


def paint_note(img: Image.Image, text: str, at: tuple[float, float], fonts: Fonts, scale: float, appear: float = 1.0,
               colour: tuple = YELLOW) -> None:
    """A rounded chip with a short remark, centred under something."""
    if appear <= 0:
        return
    font = fonts.get(SANS, 36 * scale)
    padx, h = 26 * scale, font.size * 1.6
    cx, y = at
    with fading(img, appear) as draw:
        tw = draw.textlength(text, font=font)
        draw.rounded_rectangle([cx - tw / 2 - padx, y, cx + tw / 2 + padx, y + h], radius=round(h / 2),
                               fill=mix(PANEL, colour, 0.14), outline=colour, width=max(2, round(2 * scale)))
        draw.text((cx, y + h / 2), text, font=font, fill=colour, anchor="mm")


def _line_range(ls, n: int) -> list[int]:
    if isinstance(ls, str):
        m = re.fullmatch(r"\s*(\d+)\s*(?:-\s*(\d+))?\s*", ls)
        if not m:
            return []
        a, b = int(m.group(1)), int(m.group(2) or m.group(1))
        ls = list(range(a, b + 1))
    if not isinstance(ls, list):
        return []
    out = sorted({int(x) for x in ls if isinstance(x, (int, float)) or str(x).isdigit()})
    out = [x for x in out if 1 <= x <= n]
    if out:  # one highlight is one span
        out = list(range(out[0], out[-1] + 1))
    return out


def auto_steps(lines: list[str]) -> list[dict]:
    """Plain code without steps: walk through it, one meaningful line (or pair) at a time."""
    useful = [i + 1 for i, ln in enumerate(lines) if ln.strip() and ln.strip() not in ("{", "}", "};", ")", "...")]
    if not useful:
        return [{"lines": [1], "cue": None, "note": ""}]
    group = 1 if len(useful) <= 8 else 2 if len(useful) <= 16 else 3
    steps = []
    for i in range(0, len(useful), group):
        chunk = useful[i:i + group]
        steps.append({"lines": list(range(chunk[0], chunk[-1] + 1)), "cue": None, "note": ""})
    return steps


# ---------------------------------------------------------------- boxes (sort, search, array)


@dataclass
class ArrState:
    order: list[int]  # slot -> box id
    labels: dict[int, str]  # box id -> shown value
    done: frozenset = frozenset()  # slots
    compare: tuple = ()  # slots, transient
    swapping: tuple = ()  # slots, transient
    pointers: dict = field(default_factory=dict)  # label -> slot
    window: tuple | None = None  # (lo, hi) slots still in play
    found: int | None = None
    note: str = ""
    line: int | None = None

    def copy(self) -> ArrState:
        return ArrState(list(self.order), dict(self.labels), self.done, (), (), dict(self.pointers),
                        self.window, self.found, "", None)


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return int(f) if f.is_integer() else f


def _fmt(v) -> str:
    return str(v)[:4]


BUILTIN_CODE = {
    "bubble": (
        "def bubble_sort(a):\n"
        "  n = len(a)\n"
        "  for i in range(n):\n"
        "    for j in range(n - i - 1):\n"
        "      if a[j] > a[j + 1]:\n"
        "        a[j], a[j + 1] = a[j + 1], a[j]\n"
        "  return a"
    ),
    "selection": (
        "def selection_sort(a):\n"
        "  for i in range(len(a)):\n"
        "    smallest = i\n"
        "    for j in range(i + 1, len(a)):\n"
        "      if a[j] < a[smallest]:\n"
        "        smallest = j\n"
        "    a[i], a[smallest] = a[smallest], a[i]\n"
        "  return a"
    ),
    "insertion": (
        "def insertion_sort(a):\n"
        "  for i in range(1, len(a)):\n"
        "    j = i\n"
        "    while j > 0 and a[j - 1] > a[j]:\n"
        "      a[j - 1], a[j] = a[j], a[j - 1]\n"
        "      j -= 1\n"
        "  return a"
    ),
    "binary": (
        "def binary_search(a, target):\n"
        "  lo, hi = 0, len(a) - 1\n"
        "  while lo <= hi:\n"
        "    mid = (lo + hi) // 2\n"
        "    if a[mid] == target:\n"
        "      return mid\n"
        "    if a[mid] < target:\n"
        "      lo = mid + 1\n"
        "    else:\n"
        "      hi = mid - 1\n"
        "  return -1"
    ),
    "linear": (
        "def linear_search(a, target):\n"
        "  for i in range(len(a)):\n"
        "    if a[i] == target:\n"
        "      return i\n"
        "  return -1"
    ),
}
NAMES = {"bubble": "Bubble sort", "selection": "Selection sort", "insertion": "Insertion sort",
         "binary": "Binary search", "linear": "Linear search"}
WEIGHTS = {"compare": 1.0, "swap": 1.3, "mark": 0.6, "pointer": 0.6, "set": 0.9, "range": 0.8, "found": 1.2,
           "note": 0.8, "done": 1.0}


def ev(op: str, line: int | None = None, note: str = "", pass_no: int = 1, **kw) -> dict:
    return {"op": op, "line": line, "note": note, "pass": pass_no, **kw}


def sort_events(values: list, algorithm: str) -> list[dict]:
    a = list(values)
    n = len(a)
    out: list[dict] = []
    if algorithm == "selection":
        for i in range(n):
            small = i
            out.append(ev("pointer", 3, f"start at position {i}", i + 1, labels={"i": i, "min": i}))
            for j in range(i + 1, n):
                smaller = a[j] < a[small]
                out.append(ev("compare", 5, f"{_fmt(a[j])} < {_fmt(a[small])}?" + (" yes" if smaller else " no"),
                              i + 1, i=j, j=small))
                if smaller:
                    small = j
                    out.append(ev("pointer", 6, f"new smallest: {_fmt(a[j])}", i + 1, labels={"min": j}))
            if small != i:
                out.append(ev("swap", 7, f"swap {_fmt(a[i])} and {_fmt(a[small])}", i + 1, i=i, j=small))
                a[i], a[small] = a[small], a[i]
            out.append(ev("mark", 2, f"{_fmt(a[i])} is in place", i + 1, slots=[i], labels={"i": None, "min": None}))
        out.append(ev("done", 8, "sorted!", n))
    elif algorithm == "insertion":
        out.append(ev("mark", 2, "the first box is sorted on its own", 1, slots=[0]))
        for i in range(1, n):
            j = i
            out.append(ev("pointer", 3, f"take {_fmt(a[i])}", i, labels={"j": i}))
            while j > 0:
                bigger = a[j - 1] > a[j]
                out.append(ev("compare", 4, f"{_fmt(a[j - 1])} > {_fmt(a[j])}?" + (" yes" if bigger else " no, stop"),
                              i, i=j - 1, j=j))
                if not bigger:
                    break
                out.append(ev("swap", 5, f"swap {_fmt(a[j - 1])} and {_fmt(a[j])}", i, i=j - 1, j=j))
                a[j - 1], a[j] = a[j], a[j - 1]
                j -= 1
                out.append(ev("pointer", 6, "", i, labels={"j": j}))
            out.append(ev("mark", 2, f"first {i + 1} sorted", i, slots=list(range(i + 1)), labels={"j": None}))
        out.append(ev("done", 7, "sorted!", max(1, n - 1)))
    else:  # bubble
        for i in range(n - 1):
            for j in range(n - i - 1):
                bigger = a[j] > a[j + 1]
                out.append(ev("compare", 5, f"{_fmt(a[j])} > {_fmt(a[j + 1])}?" + (" yes, swap" if bigger else " no"),
                              i + 1, i=j, j=j + 1))
                if bigger:
                    out.append(ev("swap", 6, f"swap {_fmt(a[j])} and {_fmt(a[j + 1])}", i + 1, i=j, j=j + 1))
                    a[j], a[j + 1] = a[j + 1], a[j]
            out.append(ev("mark", 3, f"{_fmt(a[n - i - 1])} bubbled to the end", i + 1, slots=[n - i - 1]))
        out.append(ev("done", 7, "sorted!", max(1, n - 1)))
    return out


def search_events(values: list, target, algorithm: str) -> list[dict]:
    a = list(values)
    out: list[dict] = []
    if algorithm == "linear":
        for i, v in enumerate(a):
            out.append(ev("pointer", 2, "", 1, labels={"i": i}))
            hit = v == target
            out.append(ev("compare", 3, f"{_fmt(v)} == {_fmt(target)}?" + (" yes!" if hit else " no"), 1, i=i, j=i))
            if hit:
                out.append(ev("found", 4, f"found at index {i}", 1, slot=i))
                return out
        out.append(ev("note", 5, f"{_fmt(target)} is not here", 1))
        return out
    lo, hi, step = 0, len(a) - 1, 1
    out.append(ev("range", 2, f"look for {_fmt(target)}", step, lo=lo, hi=hi, labels={"lo": lo, "hi": hi}))
    while lo <= hi:
        mid = (lo + hi) // 2
        out.append(ev("pointer", 4, f"middle is {_fmt(a[mid])}", step, labels={"mid": mid}))
        if a[mid] == target:
            out.append(ev("found", 6, f"found {_fmt(target)} at index {mid}", step, slot=mid))
            return out
        out.append(ev("compare", 5, f"{_fmt(a[mid])} == {_fmt(target)}? no", step, i=mid, j=mid))
        step += 1
        if a[mid] < target:
            lo = mid + 1
            out.append(ev("range", 8, f"{_fmt(a[mid])} < {_fmt(target)}: drop the left half", step, lo=lo, hi=hi,
                          labels={"lo": lo, "mid": None}))
        else:
            hi = mid - 1
            out.append(ev("range", 10, f"{_fmt(a[mid])} > {_fmt(target)}: drop the right half", step, lo=lo, hi=hi,
                          labels={"hi": hi, "mid": None}))
    out.append(ev("note", 11, f"{_fmt(target)} is not in the list", step))
    return out


def explicit_events(steps: list, n: int) -> list[dict]:
    out = []
    ok = lambda v: isinstance(v, int) and 0 <= v < n  # noqa: E731
    for s in steps if isinstance(steps, list) else []:
        if not isinstance(s, dict):
            continue
        op = str(s.get("op") or "note")
        base = {"line": s.get("line") if isinstance(s.get("line"), int) else None,
                "note": str(s.get("note") or "")[:80], "cue": s.get("cue"), "pass": 1}
        if op in ("compare", "swap") and ok(s.get("i")) and ok(s.get("j")):
            out.append({**base, "op": op, "i": s["i"], "j": s["j"]})
        elif op == "mark":
            slots = s.get("slots", s.get("i"))
            slots = list(range(n)) if slots == "all" else [slots] if isinstance(slots, int) else slots
            if isinstance(slots, list):
                out.append({**base, "op": "mark", "slots": [x for x in slots if ok(x)]})
        elif op == "set" and ok(s.get("i")):
            out.append({**base, "op": "set", "i": s["i"], "value": _fmt(s.get("value", ""))})
        elif op == "pointer" and isinstance(s.get("label"), str):
            slot = s.get("i")
            out.append({**base, "op": "pointer", "labels": {s["label"][:6]: slot if ok(slot) else None}})
        elif op == "range" and ok(s.get("lo")) and ok(s.get("hi")):
            out.append({**base, "op": "range", "lo": s["lo"], "hi": s["hi"]})
        elif op == "found" and ok(s.get("i")):
            out.append({**base, "op": "found", "slot": s["i"]})
        elif op == "done":
            out.append({**base, "op": "done"})
        elif base["note"]:
            out.append({**base, "op": "note"})
    return out


def apply_event(st: ArrState, e: dict) -> ArrState:
    s = st.copy()
    s.note, s.line = e.get("note", ""), e.get("line")
    op = e["op"]
    if op == "compare":
        s.compare = (e["i"], e["j"])
    elif op == "swap":
        i, j = e["i"], e["j"]
        s.order[i], s.order[j] = s.order[j], s.order[i]
        s.swapping = (i, j)
    elif op == "mark":
        s.done = s.done | frozenset(e.get("slots", []))
    elif op == "done":
        s.done = frozenset(range(len(s.order)))
        s.pointers = {}
        s.window = None
    elif op == "set":
        s.labels[s.order[e["i"]]] = e["value"]
        s.compare = (e["i"],)
    elif op == "range":
        s.window = (e["lo"], e["hi"])
    elif op == "found":
        s.found = e["slot"]
        s.window = None
    for label, slot in (e.get("labels") or {}).items():
        if slot is None:
            s.pointers.pop(label, None)
        else:
            s.pointers[label] = slot
    return s


class BoxesSlide(Slide):
    """sort, search and array slides: a row of boxes, optionally beside the code."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        spec = self.spec
        kind = spec["kind"]
        values = [v for v in (spec.get("values") or spec.get("array") or []) if _num(v) is not None or kind == "array"]
        values = values[:MAX_VALUES]
        if not values:
            values = [5, 2, 8, 1, 9, 3] if kind != "search" else [1, 3, 4, 7, 9, 12, 15]
        self.algorithm = ""
        if kind == "sort":
            alg = str(spec.get("algorithm") or "bubble").lower().split()[0].replace("_sort", "").replace("sort", "")
            self.algorithm = alg if alg in ("bubble", "selection", "insertion") else "bubble"
            values = [_num(v) for v in values]
            events = sort_events(values, self.algorithm)
        elif kind == "search":
            alg = str(spec.get("algorithm") or "binary").lower()
            self.algorithm = "linear" if alg.startswith("lin") else "binary"
            values = [_num(v) for v in values]
            if self.algorithm == "binary":
                values = sorted(values)
            target = _num(spec.get("target"))
            target = values[len(values) * 2 // 3] if target is None else target
            events = search_events(values, target, self.algorithm)
        else:
            events = explicit_events(spec.get("steps"), len(values))
        if not self.title and self.algorithm:
            self.title = NAMES[self.algorithm]

        start = ArrState(order=list(range(len(values))), labels={i: _fmt(v) for i, v in enumerate(values)})
        # Long sorts can be split across scenes: "passes": [2, 3] shows passes 2 to 3 only.
        passes = spec.get("passes")
        if isinstance(passes, int):
            passes = [passes, passes]
        if isinstance(passes, list) and len(passes) == 2 and all(isinstance(p, int) for p in passes):
            first, last = passes
            for e in [e for e in events if e["pass"] < first]:
                start = apply_event(start, e)
            start = ArrState(start.order, start.labels, start.done, (), (), dict(start.pointers), start.window,
                             start.found, "", None)
            events = [e for e in events if first <= e["pass"] <= last]
        self.events = events
        self.states = [start]
        for e in events:
            self.states.append(apply_event(self.states[-1], e))
        self.starts = schedule([WEIGHTS.get(e["op"], 1.0) for e in events], [e.get("cue") for e in events],
                               self.narration, self.audio_s)

        code = spec.get("code")
        if code is True or code is None:
            code = BUILTIN_CODE.get(self.algorithm) if (kind in ("sort", "search")) else None
        self.code_lines = clean_code(code) if isinstance(code, str) and code.strip() else None
        self.n = len(values)

    def state(self, t):
        k, f = progress(self.starts, t, self.duration_s)
        return k, round(ease(f), 3)

    def paint(self, state):
        k, f = state
        img, draw = self.canvas()
        x0, y0, x1, y1 = self.body_box(draw)
        before = self.states[k] if k >= 0 else self.states[0]
        after = self.states[k + 1] if k >= 0 else self.states[0]

        boxes = (x0, y0, x1, y1)
        if self.code_lines:
            if self.portrait:
                split = y0 + (y1 - y0) * 0.5
                code_box, boxes = (x0, y0, x1, round(split)), (x0, round(split + 20 * self.scale), x1, y1)
            else:
                split = x0 + (x1 - x0) * 0.5
                code_box, boxes = (x0, y0, round(split), y1), (round(split + 40 * self.scale), y0, x1, y1)
            lay = layout_code(self.code_lines, code_box, self.fonts, self.scale, max_font=38)
            line_now = after.line if k >= 0 else None
            line_was = before.line if (k > 0 and before.line) else line_now
            bar, active = None, set()
            if line_now and 1 <= line_now <= len(self.code_lines):
                was = line_was if line_was and 1 <= line_was <= len(self.code_lines) else line_now
                pos = (was - 1) + ((line_now - 1) - (was - 1)) * f
                bar, active = (pos, pos + 1), {line_now - 1}
            paint_code(draw, lay, self.code_lines, bar, active, 0.55, ease(clamp(f * 1.5)), "", self.fonts)
        self.paint_boxes(img, boxes, before, after, f)
        return img

    def paint_boxes(self, img: Image.Image, region, before: ArrState, after: ArrState, f: float) -> None:
        draw = ImageDraw.Draw(img)
        x0, y0, x1, y1 = region
        n = self.n
        s = self.scale
        width = x1 - x0
        cell = min(150 * s, width / (n * 1.25 + 0.25))
        gap = cell * 0.25
        row_w = n * cell + (n - 1) * gap
        left = x0 + (width - row_w) / 2
        cy = y0 + (y1 - y0) * 0.42
        font = self.fonts.get(SANS_BLACK, cell * 0.4)
        idx_font = self.fonts.get(MONO, cell * 0.2)
        slot_x = lambda slot: left + slot * (cell + gap)  # noqa: E731

        # Index numbers under the slots.
        for slot in range(n):
            draw.text((slot_x(slot) + cell / 2, cy + cell / 2 + 14 * s), str(slot), font=idx_font, fill=MUTED,
                      anchor="ma")

        pos_before = {bid: slot for slot, bid in enumerate(before.order)}
        pos_after = {bid: slot for slot, bid in enumerate(after.order)}

        def look(st: ArrState, slot: int) -> tuple[tuple, float]:
            """(colour, lift) of the box in `slot` for a state."""
            if st.found == slot:
                return GREEN, 0.18
            if slot in st.swapping:
                return MAGENTA, 0.0
            if slot in st.compare:
                return YELLOW, 0.14
            if slot in st.done:
                return GREEN, 0.0
            if st.window and not (st.window[0] <= slot <= st.window[1]):
                return (60, 70, 100), 0.0
            return CYAN, 0.0

        order = sorted(after.order, key=lambda bid: bid in (after.order[i] for i in after.swapping))
        for bid in order:
            sa, sb = pos_before[bid], pos_after[bid]
            c0, l0 = look(before, sa)
            c1, l1 = look(after, sb)
            colour = mix(c0, c1, f)
            lift = (l0 + (l1 - l0) * f) * cell
            x = slot_x(sa) + (slot_x(sb) - slot_x(sa)) * f
            y = cy - cell / 2 - lift
            if sa != sb:  # swapping: one box arcs over, the other under
                y += (-1 if sb > sa else 1) * math.sin(math.pi * f) * cell * 0.75
            out_of_play = colour == (60, 70, 100)
            fill = mix(PANEL, colour, 0.10 if out_of_play else 0.22)
            draw.rounded_rectangle([x, y, x + cell, y + cell], radius=round(cell * 0.16), fill=fill, outline=colour,
                                   width=max(3, round(cell * 0.035)))
            label = after.labels.get(bid, "")
            lab_font = font if draw.textlength(label, font=font) < cell * 0.86 else self.fonts.get(SANS_BLACK, cell * 0.28)
            draw.text((x + cell / 2, y + cell / 2), label, font=lab_font,
                      fill=mix(TEXT, PANEL, 0.55) if out_of_play else TEXT, anchor="mm")

        # Pointers: a small triangle and a label under the index row.
        ptr_font = self.fonts.get(MONO_BOLD, cell * 0.24)
        stacked: dict[int, int] = {}
        labels = set(before.pointers) | set(after.pointers)
        for label in sorted(labels):
            a, b = before.pointers.get(label), after.pointers.get(label)
            if a is None and b is None:
                continue
            appear = 1.0 if (a is not None and b is not None) else (f if a is None else 1 - f)
            sa = a if a is not None else b
            sb = b if b is not None else a
            slot_pos = slot_x(sa) + (slot_x(sb) - slot_x(sa)) * f + cell / 2
            level = stacked.get(sb, 0)
            stacked[sb] = level + 1
            ty = cy + cell / 2 + 14 * s + idx_font.size * 1.5 + level * ptr_font.size * 1.7
            colour = MAGENTA if label in ("mid", "min") else CYAN
            tri = ptr_font.size * 0.45
            with fading(img, appear) as d:
                d.polygon([(slot_pos, ty), (slot_pos - tri, ty + tri * 1.2), (slot_pos + tri, ty + tri * 1.2)],
                          fill=colour)
                d.text((slot_pos, ty + tri * 1.4), label, font=ptr_font, fill=colour, anchor="ma")

        note = after.note
        if note:
            ny = cy + cell / 2 + 14 * s + idx_font.size * 1.5 + 2.6 * ptr_font.size * 1.7
            ny = min(ny, y1 - 70 * s)
            paint_note(img, note, ((x0 + x1) / 2, ny), self.fonts, s, clamp(f * 2),
                       GREEN if "sorted" in note or "found" in note else YELLOW)


# ---------------------------------------------------------------- flow


class FlowSlide(Slide):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        nodes = self.spec.get("nodes") or self.spec.get("steps") or []
        self.nodes = [(nd.get("text", "") if isinstance(nd, dict) else str(nd)).strip()[:60] for nd in nodes][:MAX_NODES]
        self.notes = [str(nd.get("note") or "")[:80] if isinstance(nd, dict) else "" for nd in nodes][:MAX_NODES]
        cues = [nd.get("cue") if isinstance(nd, dict) else None for nd in nodes][:MAX_NODES]
        if not self.nodes:
            self.nodes = ["Input", "Process", "Output"]
            self.notes, cues = [""] * 3, [None] * 3
        self.starts = schedule([1.0] * len(self.nodes), cues, self.narration, self.audio_s)

    def state(self, t):
        k, f = progress(self.starts, t, self.duration_s)
        return k, round(ease(f), 3)

    def positions(self, region) -> tuple[list[tuple[float, float]], float, float]:
        x0, y0, x1, y1 = region
        n = len(self.nodes)
        s = self.scale
        if self.portrait:
            per_row = 1 if n <= 5 else 2
        else:
            per_row = n if n <= 4 else math.ceil(n / 2)
        rows = math.ceil(n / per_row)
        gap_x = 90 * s
        bw = min(400 * s, ((x1 - x0) - gap_x * (per_row - 1)) / per_row)
        bh = min(170 * s, bw * 0.55, ((y1 - y0) - 110 * s * (rows - 1)) / rows)
        gap_y = min(110 * s, ((y1 - y0) - bh * rows) / max(1, rows - 1)) if rows > 1 else 0
        total_w = per_row * bw + (per_row - 1) * gap_x
        total_h = rows * bh + (rows - 1) * gap_y
        left = x0 + ((x1 - x0) - total_w) / 2
        top = y0 + ((y1 - y0) - total_h) / 2
        out = []
        for i in range(n):
            r, c = divmod(i, per_row)
            if r % 2 == 1:
                c = per_row - 1 - c  # snake, so the arrow from row to row is short
            out.append((left + c * (bw + gap_x), top + r * (bh + gap_y)))
        return out, bw, bh

    def paint(self, state):
        k, f = state
        img, draw = self.canvas()
        region = self.body_box(draw)
        x0, y0, x1, y1 = region
        has_notes = any(self.notes)
        if has_notes:
            region = (x0, y0, x1, y1 - round(90 * self.scale))
        pos, bw, bh = self.positions(region)
        s = self.scale
        font_size = 40 * s
        for i in range(len(self.nodes)):
            if i > k:
                break
            appear = f if i == k else 1.0
            arrow = clamp(appear / 0.45) if i > 0 else 1.0
            pop = ease(clamp((appear - 0.35) / 0.65)) if i > 0 else ease(appear)
            if i > 0:
                draw_arrow(draw, pos[i - 1], pos[i], bw, bh, arrow, s)
            if pop <= 0:
                continue
            x, y = pos[i]
            current = i == k
            grow = 0.85 + 0.15 * pop
            cx, cy = x + bw / 2, y + bh / 2
            w2, h2 = bw * grow / 2, bh * grow / 2
            edge = CYAN if current else mix(CYAN, MUTED, 0.6)
            fsz = font_size
            fnt = self.fonts.get(SANS, fsz)
            lines = wrap(draw, self.nodes[i], fnt, bw * 0.86)
            while (len(lines) > 2 or len(lines) * fsz * 1.2 > bh * 0.8) and fsz > 18 * s:
                fsz -= 2
                fnt = self.fonts.get(SANS, fsz)
                lines = wrap(draw, self.nodes[i], fnt, bw * 0.86)
            with fading(img, pop) as d:
                d.rounded_rectangle([cx - w2, cy - h2, cx + w2, cy + h2], radius=round(bh * 0.18),
                                    fill=mix(PANEL, CYAN, 0.12 if current else 0.04), outline=edge,
                                    width=max(3, round(4 * s)))
                ty = cy - len(lines) * fsz * 1.2 / 2
                for ln in lines[:3]:
                    d.text((cx, ty), ln, font=fnt, fill=TEXT, anchor="ma")
                    ty += fsz * 1.2
        if has_notes and k >= 0 and self.notes[k]:
            paint_note(img, self.notes[k], ((x0 + x1) / 2, y1 - 70 * s), self.fonts, s, clamp(f * 2))
        return img


def draw_arrow(draw, a: tuple[float, float], b: tuple[float, float], bw: float, bh: float, grow: float,
               s: float) -> None:
    """Arrow from box a to box b (top-left corners), drawn to `grow` of its length."""
    ax, ay = a[0] + bw / 2, a[1] + bh / 2
    bx, by = b[0] + bw / 2, b[1] + bh / 2
    if abs(by - ay) < 1:  # same row
        sx, ex = (ax + bw / 2, bx - bw / 2) if bx > ax else (ax - bw / 2, bx + bw / 2)
        sy = ey = ay
    else:  # next row, straight down
        sx = ex = ax if abs(bx - ax) < 1 else bx
        sy, ey = ay + bh / 2, by - bh / 2
    pad = 10 * s
    length = math.hypot(ex - sx, ey - sy)
    if length < 2 * pad:
        return
    ux, uy = (ex - sx) / length, (ey - sy) / length
    sx, sy = sx + ux * pad, sy + uy * pad
    ex, ey = ex - ux * pad, ey - uy * pad
    tx, ty = sx + (ex - sx) * grow, sy + (ey - sy) * grow
    draw.line([(sx, sy), (tx, ty)], fill=CYAN, width=max(3, round(5 * s)))
    if grow > 0.6:
        head = 20 * s
        px, py = -uy, ux
        draw.polygon([(tx + ux * 4 * s, ty + uy * 4 * s), (tx - ux * head + px * head * 0.6, ty - uy * head + py * head * 0.6),
                      (tx - ux * head - px * head * 0.6, ty - uy * head - py * head * 0.6)], fill=CYAN)


# ---------------------------------------------------------------- stack and queue


class StackSlide(Slide):
    """`stack`: vertical, push and pop at the top. `queue`: horizontal, in at the back,
    out at the front."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.queue = self.spec["kind"] == "queue"
        items = [_fmt(v) for v in (self.spec.get("initial") or [])][:MAX_VALUES]
        self.ops: list[dict] = []
        for op in (self.spec.get("ops") or self.spec.get("steps") or [])[:16]:
            if isinstance(op, str):
                parts = op.split(None, 1)
                op = {"op": parts[0].lower(), "value": parts[1] if len(parts) > 1 else None}
            if not isinstance(op, dict):
                continue
            name = str(op.get("op") or "").lower()
            name = {"enqueue": "push", "add": "push", "append": "push", "dequeue": "pop", "remove": "pop",
                    "peek": "peek"}.get(name, name)
            if name in ("push", "pop", "peek"):
                self.ops.append({"op": name, "value": _fmt(op.get("value") if op.get("value") is not None else "?"),
                                 "cue": op.get("cue"), "note": str(op.get("note") or "")[:80]})
        # The contents before each op, with box ids so boxes keep their identity.
        self.contents: list[list[tuple[int, str]]] = [[(i, v) for i, v in enumerate(items)]]
        next_id = len(items)
        for op in self.ops:
            cur = list(self.contents[-1])
            if op["op"] == "push" and len(cur) < MAX_VALUES:
                cur.append((next_id, op["value"]))
                next_id += 1
            elif op["op"] == "pop" and cur:
                popped = cur.pop(0 if self.queue else -1)
                op["value"] = popped[1]
            self.contents.append(cur)
        self.starts = schedule([1.0] * len(self.ops), [o["cue"] for o in self.ops], self.narration, self.audio_s)
        self.capacity = max(4, max(len(c) for c in self.contents))
        if not self.title:
            self.title = "Queue" if self.queue else "Stack"

    def state(self, t):
        k, f = progress(self.starts, t, self.duration_s)
        return k, round(ease(f), 3)

    def paint(self, state):
        k, f = state
        img, draw = self.canvas()
        x0, y0, x1, y1 = self.body_box(draw)
        s = self.scale
        before = self.contents[k] if k >= 0 else self.contents[0]
        after = self.contents[k + 1] if k >= 0 else self.contents[0]
        op = self.ops[k] if k >= 0 else None
        cap = self.capacity
        note_h = 100 * s
        if self.queue:
            cell = min(150 * s, (x1 - x0) * 0.8 / (cap * 1.15))
            gap = cell * 0.15
            tube_w = cap * (cell + gap) + gap
            tx = x0 + ((x1 - x0) - tube_w) / 2
            ty = y0 + ((y1 - y0 - note_h) - cell) / 2
            draw.line([(tx, ty - gap), (tx + tube_w, ty - gap)], fill=PANEL_EDGE, width=max(3, round(5 * s)))
            draw.line([(tx, ty + cell + gap), (tx + tube_w, ty + cell + gap)], fill=PANEL_EDGE, width=max(3, round(5 * s)))
            slot = lambda i: (tx + gap + i * (cell + gap), ty)  # noqa: E731
            lf = self.fonts.get(MONO_BOLD, 26 * s)
            draw.text((tx, ty + cell + gap + 16 * s), "front", font=lf, fill=MUTED)
            draw.text((tx + tube_w, ty + cell + gap + 16 * s), "back", font=lf, fill=MUTED, anchor="ra")
        else:
            cell = min(130 * s, (y1 - y0 - note_h) / (cap * 1.12 + 0.6))
            gap = cell * 0.12
            col_w = cell * 2.6
            cx = (x0 + x1) / 2
            bottom = y0 + (y1 - y0 - note_h) / 2 + (cap * (cell + gap)) / 2
            wall = max(3, round(5 * s))
            left, right = cx - col_w / 2 - gap, cx + col_w / 2 + gap
            draw.line([(left, bottom - cap * (cell + gap) - gap), (left, bottom + gap), (right, bottom + gap),
                       (right, bottom - cap * (cell + gap) - gap)], fill=PANEL_EDGE, width=wall, joint="curve")
            slot = lambda i: (cx - col_w / 2, bottom - (i + 1) * (cell + gap) + gap)  # noqa: E731
        bw = cell if self.queue else cell * 2.6
        font = self.fonts.get(SANS_BLACK, cell * 0.42)

        def box(x, y, label, colour, alpha=1.0):
            with fading(img, alpha) as d:
                d.rounded_rectangle([x, y, x + bw, y + cell], radius=round(cell * 0.16), fill=mix(PANEL, colour, 0.22),
                                    outline=colour, width=max(3, round(cell * 0.035)))
                d.text((x + bw / 2, y + cell / 2), label, font=font, fill=TEXT, anchor="mm")

        ids_after = {bid: i for i, (bid, _) in enumerate(after)}
        ids_before = {bid: i for i, (bid, _) in enumerate(before)}
        for bid, label in before:
            if bid in ids_after:
                i0, i1 = ids_before[bid], ids_after[bid]
                (ax, ay), (bx, by) = slot(i0), slot(i1)
                box(ax + (bx - ax) * f, ay + (by - ay) * f, label, CYAN)
            else:  # popped: leaves the structure and fades
                ax, ay = slot(ids_before[bid])
                if self.queue:
                    box(ax - f * cell * 1.6, ay, label, MAGENTA, 1 - f)
                else:
                    box(ax, ay - f * cell * 1.8, label, MAGENTA, 1 - f)
        for bid, label in after:
            if bid not in ids_before:  # pushed: arrives from above, or from the right
                bx, by = slot(ids_after[bid])
                if self.queue:
                    box(bx + (1 - f) * cell * 2.2, by, label, YELLOW, f)
                else:
                    box(bx, by - (1 - f) * cell * 2.5, label, YELLOW, f)
        if not self.queue and after:
            tx, tyy = slot(len(after) - 1)
            lf = self.fonts.get(MONO_BOLD, 28 * s)
            draw.text((tx + bw + 30 * s, tyy + cell / 2), "<- top", font=lf, fill=CYAN, anchor="lm")
        if op is not None:
            text = op["note"] or (f"push({op['value']})" if op["op"] == "push" and not self.queue else
                                  f"enqueue({op['value']})" if op["op"] == "push" else
                                  f"pop() -> {op['value']}" if not self.queue else f"dequeue() -> {op['value']}")
            paint_note(img, text, ((x0 + x1) / 2, y1 - note_h + 20 * s), self.fonts, s, clamp(f * 2))
        return img


# ---------------------------------------------------------------- trick


class TrickSlide(Slide):
    """One tip of a list. The number and name stay at the top; then the shortcut (key caps) or a
    short snippet comes in, and after it each box as the voice reaches it."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        number = _num(self.spec.get("number"))
        self.number = str(number) if number is not None else ""
        keys = self.spec.get("keys")
        if isinstance(keys, str):
            keys = [k for k in re.split(r"\s*\+\s*", keys) if k]
        self.keys = [str(k).strip()[:14] for k in keys if str(k).strip()][:MAX_KEYS] if isinstance(keys, list) else []
        code = str(self.spec.get("code") or "")
        self.lines = [] if self.keys or not code.strip() else clean_code(code)[:MAX_SNIPPET_LINES]
        boxes = self.spec.get("boxes") or self.spec.get("points") or []
        boxes = boxes if isinstance(boxes, list) else [boxes]
        rows = [(str(b.get("text") or "").strip()[:100], b.get("cue")) if isinstance(b, dict) else (str(b).strip()[:100], None)
                for b in boxes]
        self.boxes = [r for r in rows if r[0]][:MAX_BOXES]
        self.has_top = bool(self.keys or self.lines)
        cues = ([self.spec.get("cue")] if self.has_top else []) + [cue for _, cue in self.boxes]
        self.starts = schedule([1.0] * len(cues), cues, self.narration, self.audio_s, lead=0.35)

    def state(self, t):
        k, f = progress(self.starts, t, self.duration_s)
        return k, round(ease(f), 3)

    def heading(self, draw) -> int:
        """The number in a disc and the name beside it. Returns the y below them."""
        x0, y0, x1, _ = self.box
        s = self.scale
        if not self.number and not self.title:
            return y0
        d = 96 * s if self.number else 0
        if self.number:
            draw.ellipse([x0, y0, x0 + d, y0 + d], fill=CYAN)
            font = self.fonts.get(SANS_BLACK, 50 * s)
            draw.text((x0 + d / 2, y0 + d / 2), self.number, font=font, fill=PANEL, anchor="mm")
        if self.title:
            left = x0 + (d + 28 * s if self.number else 0)
            font = text_fit(draw, self.title, self.fonts, SANS_BLACK, 64 * s, x1 - left, 30 * s)
            draw.text((left, y0 + 48 * s), self.title, font=font, fill=TEXT, anchor="lm")
        return round(y0 + 136 * s)

    def paint_keys(self, draw, region, f: float) -> None:
        x0, y0, x1, y1 = region
        s = self.scale
        size = 60 * s
        while True:
            font = self.fonts.get(SANS, size)
            widths = [max(size * 2.1, draw.textlength(k, font=font) + size * 1.1) for k in self.keys]
            gap = size * 1.05
            total = sum(widths) + gap * (len(widths) - 1)
            if total <= x1 - x0 or size <= 20 * s:
                break
            size -= 2 * s
        h = size * 2.1
        x = (x0 + x1) / 2 - total / 2
        y = (y0 + y1) / 2 - h / 2 + (1 - f) * 24 * s
        depth = size * 0.16
        for i, (key, w) in enumerate(zip(self.keys, widths)):
            r = round(size * 0.35)
            draw.rounded_rectangle([x, y + depth, x + w, y + h + depth], radius=r, fill=PANEL_EDGE)
            draw.rounded_rectangle([x, y, x + w, y + h], radius=r, fill=BAR,
                                   outline=YELLOW, width=max(2, round(4 * s)))
            draw.text((x + w / 2, y + h / 2), key, font=font, fill=TEXT, anchor="mm")
            x += w
            if i < len(self.keys) - 1:
                draw.text((x + gap / 2, y + h / 2), "+", font=font, fill=MUTED, anchor="mm")
            x += gap

    def paint(self, state):
        """The newest part is drawn on a copy that is blended in, so it fades cleanly on any background."""
        k, f = state
        if k < 0:
            return self.compose(-1, 1.0)
        whole = self.compose(k, f)
        return whole if f >= 1 else Image.blend(self.compose(k - 1, 1.0), whole, f)

    def compose(self, k: int, f: float) -> Image.Image:
        """Everything up to step k; `f` is how far the newest part has slid into place."""
        img, draw = self.canvas()
        x0, _, x1, y1 = self.box
        y0 = self.heading(draw)
        s = self.scale
        shown = k - 1 if self.has_top else k  # index of the newest box
        split = y0 + (y1 - y0) * (0.44 if self.boxes else 1.0)
        if self.has_top and k >= 0:
            if self.keys:
                self.paint_keys(draw, (x0, y0, x1, split), f if k == 0 else 1.0)
            else:
                lay = layout_code(self.lines, (x0, y0, x1, round(split - 20 * s)), self.fonts, s, max_font=42)
                paint_code(draw, lay, self.lines, None, set(), 0.0, 0.0, str(self.spec.get("file") or ""), self.fonts)
        if not self.boxes:
            return img
        top = split if self.has_top else y0
        n = len(self.boxes)
        gap = 36 * s
        across = 1 if self.portrait else n
        down = n if self.portrait else 1
        bw = min(((x1 - x0) - gap * (across - 1)) / across, 1100 * s)
        # One size of letters for all boxes: the largest at which every text fits.
        size = 48 * s
        room = ((y1 - top) - gap * (down - 1)) / down
        while True:
            font = self.fonts.get(SANS, size)
            texts = [wrap(draw, text, font, bw - 72 * s) for text, _ in self.boxes]
            tall = max(len(t) for t in texts) * size * 1.25 + 72 * s
            widest = max(draw.textlength(ln, font=font) for t in texts for ln in t)
            if (tall <= room and widest <= bw - 72 * s) or size <= 22 * s:
                break
            size -= 2 * s
        bh = min(room, max(tall, 170 * s))
        left = (x0 + x1) / 2 - (across * bw + (across - 1) * gap) / 2
        first = top + ((y1 - top) - (down * bh + (down - 1) * gap)) / 2
        for i, lines in enumerate(texts):
            if i > shown:
                break
            appear = f if i == shown else 1.0
            current = i == shown
            x = left + (0 if self.portrait else i * (bw + gap))
            y = first + (i * (bh + gap) if self.portrait else 0) + (1 - appear) * 30 * s
            edge = CYAN if current else mix(CYAN, MUTED, 0.6)
            draw.rounded_rectangle([x, y, x + bw, y + bh], radius=round(24 * s),
                                   fill=mix(PANEL, CYAN, 0.10 if current else 0.03),
                                   outline=edge, width=max(2, round(4 * s)))
            ty = y + bh / 2 - len(lines) * size * 1.25 / 2
            for ln in lines:
                draw.text((x + bw / 2, ty), ln, font=font, fill=TEXT, anchor="ma")
                ty += size * 1.25
        return img


SLIDES = {"code": CodeSlide, "sort": BoxesSlide, "search": BoxesSlide, "array": BoxesSlide, "flow": FlowSlide,
          "stack": StackSlide, "queue": StackSlide, "points": PointsSlide, "title": TitleSlide,
          "trick": TrickSlide}


def build_slide(spec: dict, size: tuple[int, int], fonts_dir: Path, narration: str, audio_s: float,
                duration_s: float, backdrop: str = DEFAULT_BACKDROP) -> Slide:
    kind = spec.get("kind")
    cls = SLIDES.get(kind)
    if cls is None:
        raise SlideError(f"unknown slide kind {kind!r}; known: {', '.join(KINDS)}")
    return cls(spec, size, Fonts(fonts_dir), narration, audio_s, duration_s, backdrop)


# ---------------------------------------------------------------- output


def intro(img: Image.Image, size: tuple[int, int], t: float, backdrop: str = DEFAULT_BACKDROP) -> Image.Image:
    a = ease(t / INTRO_S)
    return img if a >= 1 else Image.blend(background(size, backdrop), img, a)


def render_still(slide: Slide, out_path: Path) -> None:
    """The finished state of the slide, for the review page and thumbnails."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    slide.frame(slide.duration_s + 10).save(out_path, "PNG")


def render_clip(slide: Slide, frames: int, ffmpeg: str, encode_args: list[str], out_rel: str, cwd: Path) -> None:
    """Draw `frames` frames and pipe them to FFmpeg. Unchanged frames are drawn once."""
    w, h = slide.size
    cmd = [ffmpeg, "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(FPS), "-i", "pipe:0",
           *encode_args, "-an", out_rel]
    proc = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    last_key, last_bytes = None, b""
    try:
        for n in range(frames):
            t = n / FPS
            st = slide.state(t)
            fade = 1.0 if getattr(slide, "continues", False) else round(ease(t / INTRO_S), 2)
            key = (st, fade)
            if key != last_key:
                frame = slide.paint(st)
                last_bytes = (frame if fade >= 1 else intro(frame, slide.size, t, slide.backdrop)).tobytes()
                last_key = key
            proc.stdin.write(last_bytes)
        proc.stdin.close()
    except BrokenPipeError:
        pass
    err = proc.stderr.read().decode("utf-8", "replace")
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg failed while encoding slides: {err.strip()[-600:]}")
