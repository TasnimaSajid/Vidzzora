"""upload/metadata.txt: everything the owner pastes into YouTube Studio, plus the checklist
to work through before publishing. The tool never uploads."""

from __future__ import annotations

from urllib.parse import urlparse

from vidforge.script import Script, Source

TITLE_LIMIT = 100  # YouTube's title limit, in characters
TAGS_LIMIT = 500  # YouTube's limit for all tags together, in characters

CHECKLIST = [
    "Check YouTube's current rules on altered or synthetic content and set the disclosure in "
    "YouTube Studio (Details > Altered content) if they apply.",
    "The narration is an AI voice and the pictures are AI-generated. Say so if the rules ask for it.",
    "Every source in the list above was opened and checked by you (vf check).",
    "You watched the first minute and the spot-check segments of final.mp4.",
    "The music track's licence allows monetized YouTube use.",
    "You chose one thumbnail from the upload folder.",
]


def source_line(src: Source) -> str:
    who = src.publisher or (urlparse(src.url).hostname or "").removeprefix("www.")
    parts = [p for p in (src.title, who) if p]
    year = f" ({src.year})" if src.year else ""
    return f"- {', '.join(parts)}{year}: {src.url}"


def unique_sources(script: Script) -> list[Source]:
    """One line per URL, in order of first use."""
    seen, out = set(), []
    for src in script.sources:
        if src.url not in seen:
            seen.add(src.url)
            out.append(src)
    return out


def tags_text(tags: list[str]) -> str:
    text, used = [], 0
    for tag in tags:
        cost = len(tag) + (2 if text else 0)  # ", " between tags
        if used + cost > TAGS_LIMIT:
            break
        text.append(tag)
        used += cost
    return ", ".join(text)


def render_metadata(script: Script, thumbnails: list[str], music_note: str | None,
                    music_credit: str | None = None) -> str:
    yt = script.youtube
    out = ["TITLE OPTIONS"]
    for i, title in enumerate(yt.title_options, start=1):
        flag = "" if len(title) <= TITLE_LIMIT else f"  (too long: {len(title)} characters)"
        out.append(f"{i}. {title}{flag}")
    out += ["", "DESCRIPTION", yt.description.strip()]
    # CC BY music needs its credit in the description itself; some composers claim videos without it.
    if music_credit:
        out += ["", music_credit]
    sources = unique_sources(script)
    if sources:
        out += ["", "Sources:"] + [source_line(s) for s in sources]
    out += ["", "TAGS", tags_text(yt.tags)]
    out += ["", "THUMBNAILS"] + [f"- {name}" for name in thumbnails]
    if music_note:
        out += ["", "MUSIC", music_note]
    out += ["", "BEFORE YOU PUBLISH"] + [f"[ ] {item}" for item in CHECKLIST]
    return "\n".join(out) + "\n"
