"""Burned-in captions. Narration is split into short phrases, and each phrase gets a share
of its scene's spoken time in proportion to its character count."""

from __future__ import annotations

from dataclasses import dataclass

from vidforge.brands import CaptionProfile
from vidforge.config import VIDEO_SIZE
from vidforge.timeline import SceneTiming

MAX_WORDS = 7
MAX_CHARS = 42
# 9:16 is 1080 wide: shorter lines, and captions sit above the Shorts/Reels buttons.
PORTRAIT_MAX_WORDS = 4
PORTRAIT_MAX_CHARS = 20
PORTRAIT_SCALE = 1.15  # captions a little larger on a phone screen
PORTRAIT_MARGIN_BOTTOM = 420
_SENTENCE_END = (".", "?", "!", ";", ":")


@dataclass(frozen=True)
class Cue:
    start_s: float
    end_s: float
    text: str


def split_phrases(narration: str, max_words: int = MAX_WORDS, max_chars: int = MAX_CHARS) -> list[str]:
    # Split at sentence ends first, so a caption never straddles two sentences.
    sentences: list[list[str]] = [[]]
    for word in narration.split():
        sentences[-1].append(word)
        if word.endswith(_SENTENCE_END):
            sentences.append([])

    phrases: list[str] = []
    for words in sentences:
        if not words:
            continue
        chunks = _greedy(words, max_words, max_chars)
        # Re-split with an even word count, so an 8-word sentence becomes 4 + 4, not 7 + 1.
        even = _greedy(words, -(-len(words) // len(chunks)), max_chars)
        phrases += [" ".join(c) for c in (even if len(even) == len(chunks) else chunks)]
    return phrases


def _greedy(words: list[str], max_words: int, max_chars: int) -> list[list[str]]:
    chunks: list[list[str]] = [[]]
    for word in words:
        current = chunks[-1]
        if current and (len(current) >= max_words or len(" ".join([*current, word])) > max_chars):
            chunks.append([])
        chunks[-1].append(word)
    return chunks


def phrase_limits(size: tuple[int, int]) -> tuple[int, int]:
    return (PORTRAIT_MAX_WORDS, PORTRAIT_MAX_CHARS) if size[0] < size[1] else (MAX_WORDS, MAX_CHARS)


def scene_cues(narration: str, timing: SceneTiming, size: tuple[int, int] = VIDEO_SIZE) -> list[Cue]:
    phrases = split_phrases(narration, *phrase_limits(size))
    # Spread over the spoken part only; the pause after the scene stays caption-free.
    spoken = min(timing.audio_s, timing.duration_s)
    total_chars = sum(len(p) for p in phrases) or 1
    cues, t = [], timing.start_s
    for i, phrase in enumerate(phrases):
        share = spoken * len(phrase) / total_chars
        end = timing.start_s + spoken if i == len(phrases) - 1 else t + share
        cues.append(Cue(t, end, phrase))
        t = end
    return cues


def build_cues(
    narrations: list[str], timings: list[SceneTiming], size: tuple[int, int] = VIDEO_SIZE
) -> list[Cue]:
    return [
        cue for text, timing in zip(narrations, timings, strict=True) for cue in scene_cues(text, timing, size)
    ]


def _ass_time(seconds: float) -> str:
    cs = max(0, int(seconds * 100 + 1e-6))  # floor, so a cue never runs past its scene
    h, rem = divmod(cs, 360_000)
    m, rem = divmod(rem, 6_000)
    s, cs = divmod(rem, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _ass_colour(hex_colour: str) -> str:
    """#RRGGBB -> &H00BBGGRR (ASS stores colours as alpha, blue, green, red)."""
    c = hex_colour.lstrip("#")
    if len(c) != 6:
        raise ValueError(f"caption colour must be #RRGGBB, got {hex_colour!r}")
    return f"&H00{c[4:6]}{c[2:4]}{c[0:2]}".upper()


def font_family(font: str) -> tuple[str, bool]:
    """'Montserrat-Bold' -> ('Montserrat', True): libass matches on family plus weight."""
    family, _, style = font.partition("-")
    return family, "bold" in style.lower() or "black" in style.lower()


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", " ")


@dataclass(frozen=True)
class Mark:
    """A timeline date and label, shown top-left for one scene."""

    start_s: float
    end_s: float
    date: str
    label: str = ""


@dataclass(frozen=True)
class Title:
    """Big words in the middle of the frame as a scene opens: a name, a place, a year."""

    start_s: float
    scene_s: float
    text: str


TITLE_MAX_S = 3.2  # on screen this long at most, and never past the scene's end
TITLE_SCALE = 1.9  # times the caption size
BOUNCE_STEP_MS = 140  # each word of a "bounce" title lands this long after the one before
BOUNCE_ACCENT = "&H00D7FF&"  # the last word's colour, #FFD700 in ASS's blue-green-red order


def _bounce_title(t: Title, end_s: float, width: int, height: int, size: int) -> str:
    """A title whose words drop in one after another with a little overshoot and a tilt,
    the last word in yellow, near the top so the picture's figure stays clear; every word
    swells and fades together at the end."""
    words = [_escape(w) for w in t.text.strip().upper().split()]
    total_ms = round((end_s - t.start_s) * 1000)
    out_ms = max(total_ms - 260, 0)
    parts = []
    for i, word in enumerate(words):
        a = i * BOUNCE_STEP_MS
        colour = f"\\c{BOUNCE_ACCENT}" if i == len(words) - 1 and len(words) > 1 else ""
        parts.append(
            f"{{{colour}\\alpha&HFF&\\fscx30\\fscy30"
            f"\\t({a},{a + 170},\\alpha&H00&\\fscx122\\fscy122)\\t({a + 170},{a + 300},\\fscx100\\fscy100)"
            f"\\t({out_ms},{total_ms},\\alpha&HFF&\\fscx130\\fscy130)}}{word}"
        )
    tilt = f"\\frz-6\\t(0,{len(words) * BOUNCE_STEP_MS + 200},\\frz0)"
    # Long titles shrink to fit: bold capitals run about 0.75 of the font size per letter.
    fit = min(size, round(width * 0.9 / (0.75 * max(len(t.text.strip()), 1))))
    lead = f"{{\\an8\\fs{fit}\\pos({width // 2},{round(height * 0.12)}){tilt}}}"
    return f"Dialogue: 2,{_ass_time(t.start_s)},{_ass_time(end_s)},Title,,0,0,0,,{lead}" + " ".join(parts)


def render_ass(
    cues: list[Cue],
    style: CaptionProfile,
    size: tuple[int, int] = VIDEO_SIZE,
    marks: list[Mark] | None = None,
    titles: list[Title] | None = None,
    marks_above_heading: bool = False,
) -> str:
    family, bold = font_family(style.font)
    width, height = size
    portrait = width < height
    side = 70 if portrait else 120
    bottom = max(style.margin_bottom, PORTRAIT_MARGIN_BOTTOM) if portrait else style.margin_bottom
    caption_size = round(style.size * PORTRAIT_SCALE) if portrait else style.size
    # Timeline marks: a big date with a smaller label under it, top-left, in a dark box.
    date_size = round(style.size * 1.5)
    label_size = round(style.size * 0.75)
    mark_top = 220 if portrait else 70
    # Slides draw their own heading top-left, exactly where the mark sits, so on those videos the
    # mark is one small line in the strip above the heading, on the right (28 Dec 2026: "00:40 /
    # First Iteration" was landing on top of "The basic loop").
    heading_top = round(height * (0.08 if portrait else 0.06))  # render/slides.py content_box
    line_size = max(round(style.size * 0.56), 24)
    line_top = max(heading_top - line_size - 12, 8)
    line_side = round(width * (0.06 if portrait else 0.045))
    title_size = round(caption_size * TITLE_SCALE)
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,{family},{caption_size},{_ass_colour(style.colour)},&H000000FF,&H00000000,&H80000000,{-1 if bold else 0},0,0,0,100,100,0,0,1,{style.outline},1,2,{side},{side},{bottom},1
Style: Mark,{family},{date_size},{_ass_colour(style.colour)},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,{style.outline},2,7,{side},{side},{mark_top},1
Style: MarkLine,{family},{line_size},{_ass_colour(style.colour)},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,{max(style.outline - 1, 2)},1,9,{line_side},{line_side},{line_top},1
Style: Title,{family},{title_size},{_ass_colour(style.colour)},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,2,0,1,{style.outline + 2},4,5,{side},{side},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [
        f"Dialogue: 0,{_ass_time(c.start_s)},{_ass_time(c.end_s)},Caption,,0,0,0,,{_escape(c.text)}"
        for c in cues
    ]
    for m in marks or []:
        if marks_above_heading:
            text = _escape(m.date) + (f"  ·  {_escape(m.label.strip())}" if m.label.strip() else "")
            # One line only: a long label shrinks instead of wrapping down onto the heading.
            fit = min(line_size, round((width - 2 * line_side) / (0.66 * max(len(text), 1))))
            size_tag = f"\\fs{fit}" if fit < line_size else ""
            lines.append(
                f"Dialogue: 1,{_ass_time(m.start_s)},{_ass_time(m.end_s)},MarkLine,,0,0,0,,{{\\fad(250,200){size_tag}}}{text}"
            )
            continue
        text = _escape(m.date)
        if m.label.strip():
            text += f"\\N{{\\fs{label_size}}}{_escape(m.label)}"
        lines.append(f"Dialogue: 1,{_ass_time(m.start_s)},{_ass_time(m.end_s)},Mark,,0,0,0,,{{\\fad(250,200)}}{text}")
    for t in titles or []:
        end = t.start_s + min(TITLE_MAX_S, max(t.scene_s - 0.2, 0.4))
        if style.title_style == "bounce":
            lines.append(_bounce_title(t, end, width, height, title_size))
            continue
        text = _escape(t.text.strip().upper())
        # Pops in a touch small and settles to full size, then fades out.
        lines.append(
            f"Dialogue: 2,{_ass_time(t.start_s)},{_ass_time(end)},Title,,0,0,0,,"
            f"{{\\fad(150,350)\\fscx92\\fscy92\\t(0,250,\\fscx100\\fscy100)}}{text}"
        )
    return header + "\n".join(lines) + "\n"


def _srt_time(seconds: float) -> str:
    ms = max(0, int(seconds * 1000 + 1e-6))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def render_srt(cues: list[Cue]) -> str:
    """The captions as an .srt file, for YouTube Studio's Subtitles page."""
    return "\n".join(f"{i}\n{_srt_time(c.start_s)} --> {_srt_time(c.end_s)}\n{c.text}\n" for i, c in enumerate(cues, start=1))
