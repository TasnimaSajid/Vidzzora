"""A slide made from a scene's narration alone, for scripts that came without one.

Some of the free script writers leave the slide out. Such a scene used to show only the
video's title for as long as the voice spoke. Now its words become a trick slide: the
number ("Third trick:"), the shortcut as key caps ("control shift p") and the rest as
short boxes that appear as the voice reaches them.
"""

from __future__ import annotations

import re

MAX_BOXES = 3
MAX_CHARS = 90

_ORDINALS = ("first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth "
             "fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth").split()
_CARDINALS = ("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
              "seventeen eighteen nineteen twenty").split()
_ITEM = r"(?P<item>trick|tip|hack|step|shortcut|feature|setting|rule|mistake|reason|way)"
_LEAD = re.compile(
    rf"^(?:(?:and|now|next|then|our|the|your)[\s,]+)*(?:(?P<ord>{'|'.join(_ORDINALS)})\s+{_ITEM}"
    rf"|{_ITEM.replace('item', 'item2')}\s+(?:number\s+)?(?P<num>\d{{1,2}}|{'|'.join(_CARDINALS)}))\b\s*(?:is|:|,|\.|-)?\s*",
    re.I,
)
_MOD = r"(?:control|ctrl|command|cmd|shift|alt|option)"
_NAMED = (r"(?:mouse\s+drag|drag|left\s+click|right\s+click|click|(?:up|down|left|right)\s+arrow|arrow(?:\s+keys?)?|backslash|"
          r"slash|backtick|space(?:bar)?|enter|return|escape|tab|delete|backspace|period|comma|f1[0-2]|f[1-9])")
_LETTER = r"(?:[b-z0-9]|a(?=\s*(?:[,.;:]|$|to\b|and\b)))"
_JOIN = r"(?:\s*\+\s*|\s+(?:(?:plus|and)\s+)?(?:an?\s+(?=[a-z]{2}))?)"
_KEYS = re.compile(
    rf"(?:\b(?:by\s+)?(?:use|using|press|pressing|hit|hitting|with|via)\s+)?"
    rf"\b(?P<keys>{_MOD}(?:{_JOIN}{_MOD})*{_JOIN}(?:{_NAMED}|{_LETTER})\b(?:\s+[b-z]\b)?)",
    re.I,
)
_NAMES = {"control": "Ctrl", "ctrl": "Ctrl", "command": "Cmd", "cmd": "Cmd", "escape": "Esc", "backslash": "\\",
          "slash": "/", "backtick": "`", "spacebar": "Space", "return": "Enter", "period": ".", "comma": ","}


def key_caps(text: str) -> list[str]:
    """"control alt shift and mouse drag" becomes Ctrl, Alt, Shift, Mouse drag."""
    words = [w for w in re.split(r"[\s+]+", text.lower()) if w not in ("", "plus", "and", "a", "an") or w == text.lower()[-1:]]
    out: list[str] = []
    i = 0
    while i < len(words):
        pair = " ".join(words[i:i + 2])
        if pair in ("mouse drag", "left click", "right click", "up arrow", "down arrow", "left arrow", "right arrow",
                    "arrow keys", "arrow key"):
            out.append("Arrow keys" if pair.startswith("arrow") else pair.capitalize())
            i += 2
            continue
        out.append(_NAMES.get(words[i], words[i].capitalize()))
        i += 1
    return out


def _tidy(text: str) -> str:
    text = re.sub(r"\s+", " ", text).strip(" ,;:.-")
    text = re.sub(r"^(?:to|and|then|which|that|but)\s+", "", text, flags=re.I)
    return text[:1].upper() + text[1:]


def _parts(text: str) -> list[str]:
    """Short phrases, at the pauses of the sentence and before a "to do something"."""
    out: list[str] = []
    for piece in re.split(r"(?<=[.!?;:,])\s+|\n", text):
        halves = re.split(r"\s+(?=to\s)", piece, maxsplit=1)
        out += halves if len(halves) == 2 and all(len(h.split()) >= 3 for h in halves) else [piece]
    return out


def slide_from_narration(narration: str, title: str | None = None) -> dict | None:
    """The trick slide for a sentence or two of narration; None when there is nothing to say."""
    text = " ".join(narration.split())
    number, item = None, ""
    lead = _LEAD.match(text)
    if lead:
        if lead["ord"]:
            number = _ORDINALS.index(lead["ord"].lower()) + 1
        else:
            n = lead["num"].lower()
            number = int(n) if n.isdigit() else _CARDINALS.index(n) + 1
        item = (lead["item"] or lead["item2"]).capitalize()
        text = text[lead.end():]
    keys: list[str] = []
    pieces = [text]
    found = _KEYS.search(text)
    if found:
        keys = key_caps(found["keys"])
        pieces = [text[:found.start()], text[found.end():]]
    raw = [p for piece in pieces for p in _parts(piece) if _tidy(p)]
    merged: list[str] = []
    for p in raw:  # a single word is no box of its own
        if merged and len(merged[-1].split()) < 2:
            merged[-1] = f"{merged[-1].strip()} {p.strip()}"
        else:
            merged.append(p)
    if len(merged) > 1 and len(merged[-1].split()) < 2:
        last = merged.pop()
        merged[-1] = f"{merged[-1].strip()} {last.strip()}"
    if len(merged) > MAX_BOXES:
        merged = [*merged[:MAX_BOXES - 1], " ".join(merged[MAX_BOXES - 1:])]
    heading = (title or "").strip()
    if not heading and number is not None:
        heading, number = f"{item} {number}", None  # the number is in the heading already
    boxes = [{"text": _tidy(p)[:MAX_CHARS], "cue": " ".join(p.split()[:4])} for p in merged]
    if not boxes and not keys:
        return None
    return {"kind": "trick", "number": number, "title": heading, "keys": keys, "boxes": boxes}
