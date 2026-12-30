"""Pictures drawn on this machine instead of by the image model: a code slide for
`visual: code` and a framed book cover for `visual: cover`. Free and instant."""

from __future__ import annotations

import io
import ipaddress
import re
import socket
from pathlib import Path
from urllib.parse import urlparse

import httpx
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from vidforge.providers.image.util import fit_to

CARD_RECIPE = 1  # bump when the drawing changes, to invalidate cached cards
MONO_FONT = "JetBrainsMono-Regular.ttf"
MAX_CODE_LINES = 22
MAX_COVER_BYTES = 10 * 1024 * 1024

BG = (11, 16, 32)
PANEL = (19, 26, 46)
BAR = (28, 37, 64)
TEXT = (232, 236, 247)
MUTED = (125, 138, 170)
COLOURS = {
    "comment": (125, 138, 170),
    "string": (215, 255, 58),
    "number": (255, 193, 74),
    "keyword": (110, 150, 255),
    "call": (95, 224, 160),
}
_KEYWORDS = (
    "def|class|return|if|elif|else|for|while|in|import|from|as|try|except|finally|with|lambda|"
    "yield|await|async|function|const|let|var|new|public|private|static|void|int|float|string|"
    "bool|true|false|True|False|None|null|undefined|switch|case|break|continue|struct|fn|pub|"
    "interface|type|enum|export|default|extends|implements|this|self|select|where"
)
_TOKEN = re.compile(
    r"(?P<comment>#.*$|//.*$)"
    r"|(?P<string>\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`[^`]*`)"
    r"|(?P<number>\b\d+(?:\.\d+)?\b)"
    rf"|(?P<keyword>\b(?:{_KEYWORDS})\b)"
    r"|(?P<call>\b[A-Za-z_]\w*(?=\())",
)


class CardError(Exception):
    pass


def tokenize(line: str) -> list[tuple[str, str]]:
    """Split one line into (kind, text) pieces; kind is "" for plain text."""
    out, pos = [], 0
    for m in _TOKEN.finditer(line):
        if m.start() > pos:
            out.append(("", line[pos:m.start()]))
        out.append((m.lastgroup or "", m.group()))
        pos = m.end()
    if pos < len(line):
        out.append(("", line[pos:]))
    return out


def clean_code(source: str) -> list[str]:
    """Tabs to spaces, markdown fences dropped, blank edges trimmed, long files cut."""
    lines = [ln.rstrip().replace("\t", "    ") for ln in source.replace("\r\n", "\n").split("\n")]
    lines = [ln for ln in lines if not ln.strip().startswith("```")]
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    if len(lines) > MAX_CODE_LINES:
        lines = [*lines[: MAX_CODE_LINES - 1], "..."]
    return lines or [""]


def render_code_card(source: str, size: tuple[int, int], font_path: Path, out_path: Path) -> None:
    """An editor window on a dark background, with the code as large as fits."""
    width, height = size
    lines = clean_code(source)
    img = Image.new("RGB", size, BG)
    draw = ImageDraw.Draw(img)

    margin = round(min(width, height) * 0.09)
    bar_h = round(min(width, height) * 0.065)
    pad = round(min(width, height) * 0.045)
    box_w = width - 2 * margin
    inner_w = box_w - 2 * pad
    longest = max(len(ln) for ln in lines) or 1
    max_body_h = height - 2 * margin - bar_h - 2 * pad

    font, line_h = None, 0
    for font_size in range(round(min(width, height) * 0.07), 15, -2):
        font = ImageFont.truetype(str(font_path), font_size)
        line_h = round(font_size * 1.5)
        if font.getlength("M") * longest <= inner_w and line_h * len(lines) <= max_body_h:
            break
    box_h = bar_h + 2 * pad + line_h * len(lines)
    top = (height - box_h) // 2
    radius = round(bar_h * 0.45)
    draw.rounded_rectangle([margin, top, margin + box_w, top + box_h], radius=radius, fill=PANEL)
    draw.rounded_rectangle(
        [margin, top, margin + box_w, top + bar_h], radius=radius, fill=BAR, corners=(True, True, False, False)
    )
    dot = round(bar_h * 0.18)
    for i, colour in enumerate(((255, 95, 86), (255, 189, 46), (39, 201, 63))):
        cx = margin + pad + i * dot * 3.2
        draw.ellipse([cx - dot, top + bar_h / 2 - dot, cx + dot, top + bar_h / 2 + dot], fill=colour)

    char_w = font.getlength("M")
    max_chars = int(inner_w // char_w)
    y = top + bar_h + pad
    for line in lines:
        x, used = margin + pad, 0
        for kind, text in tokenize(line):
            text = text[: max(0, max_chars - used)]
            if not text:
                break
            draw.text((x, y), text, font=font, fill=COLOURS.get(kind, TEXT))
            x += font.getlength(text)
            used += len(text)
        y += line_h
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")


def _public_https(url: str) -> None:
    """Covers are fetched from a URL a user typed, so only public https hosts are allowed."""
    parts = urlparse(url)
    if parts.scheme != "https" or not parts.hostname:
        raise CardError("cover address must be an https link")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or 443, proto=socket.IPPROTO_TCP)
    except OSError as exc:
        raise CardError(f"cover host {parts.hostname} not found") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise CardError("cover address points at a private network")


def fetch_cover(url: str, client: httpx.Client | None = None) -> Image.Image:
    _public_https(url)
    own = client is None
    client = client or httpx.Client(timeout=httpx.Timeout(30.0, connect=10.0))
    try:
        with client.stream("GET", url, follow_redirects=False, headers={"User-Agent": "vidforge"}) as resp:
            if resp.status_code != 200:
                raise CardError(f"cover link answered {resp.status_code}")
            data = bytearray()
            for chunk in resp.iter_bytes():
                data += chunk
                if len(data) > MAX_COVER_BYTES:
                    raise CardError("cover picture is larger than 10 MB")
    except httpx.HTTPError as exc:
        raise CardError(f"cover could not be downloaded: {type(exc).__name__}") from exc
    finally:
        if own:
            client.close()
    try:
        img = Image.open(io.BytesIO(bytes(data)))
        img.load()
    except Exception as exc:  # noqa: BLE001
        raise CardError("cover link is not a picture") from exc
    if min(img.size) < 120:
        raise CardError("cover picture is too small")
    return img.convert("RGB")


def render_cover_card(cover: Image.Image, size: tuple[int, int], out_path: Path) -> None:
    """The cover, upright and whole, over a blurred and darkened copy of itself."""
    width, height = size
    back = fit_to(cover, width, height).filter(ImageFilter.GaussianBlur(40))
    back = Image.blend(back, Image.new("RGB", size, BG), 0.45)
    target_h = round(height * (0.62 if width < height else 0.78))
    target_w = round(target_h * cover.width / cover.height)
    if target_w > width * 0.8:
        target_w = round(width * 0.8)
        target_h = round(target_w * cover.height / cover.width)
    front = cover.resize((target_w, target_h), Image.Resampling.LANCZOS)
    x, y = (width - target_w) // 2, (height - target_h) // 2
    shadow = Image.new("L", size, 0)
    ImageDraw.Draw(shadow).rectangle([x + 14, y + 22, x + target_w + 14, y + target_h + 22], fill=170)
    back = Image.composite(Image.new("RGB", size, (0, 0, 0)), back, shadow.filter(ImageFilter.GaussianBlur(24)))
    back.paste(front, (x, y))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    back.save(out_path, "PNG")
