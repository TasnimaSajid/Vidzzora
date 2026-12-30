"""The copying check: narration must be in the script's own words.

`vf fetch-sources` downloads the text of every source URL into the project's sources/ folder.
Lint then compares each narration sentence with that text and flags:

- **copied**: 8 or more consecutive words identical to a source (an error), and
- **close**: a sentence that closely follows one source sentence (a warning).

Words inside quotation marks in the narration are skipped: a short, marked quote is allowed.
"""

from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from html.parser import HTMLParser
from pathlib import Path

import httpx

from vidforge.script import Script

SOURCES_DIR = "sources"
INDEX_FILE = "index.json"
COPY_RUN = 8  # consecutive identical words that count as copying
# SequenceMatcher ratio, on words, that counts as closely following. A starting guess, tuned on
# the Blockbuster script: 0.5 caught its one known close mirror (0.55) and three factual
# paraphrases; 0.75 caught nothing. "close" is only a warning.
CLOSE_RATIO = 0.5
MIN_PAGE_CHARS = 500
BOT_CHECK = re.compile(
    r"client challenge|a required part of this site couldn|enable javascript|access denied|"
    r"verify you are (a )?human|captcha|are you a robot",
    re.I,
)
MIN_CLOSE_WORDS = 8

STOPWORDS = set(
    "a an the and or but of to in on at by for with from as is was were be been are it its this that "
    "these those he she they them his her their we our you your i not no so than then there here "
    "which who whom what when where while had has have did do does will would can could".split()
)


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "head", "nav", "footer", "form"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        elif tag in ("p", "br", "div", "li", "h1", "h2", "h3", "h4", "tr", "section", "article"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def html_to_text(raw: str) -> str:
    if "<" not in raw[:2000]:
        return raw
    parser = _Text()
    parser.feed(raw)
    text = html.unescape("".join(parser.parts))
    return re.sub(r"[ \t\r\f\v]+", " ", text)


def words(text: str) -> list[str]:
    text = text.lower().replace("’", "'").replace("‘", "'")
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?", text)


def strip_quotes(text: str) -> str:
    """Drop quoted spans: a marked quote is the narrator citing someone, not copying."""
    return re.sub(r"[\"“][^\"”]{0,200}[\"”]", " ", text)


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if s.strip()]


# --- fetching ----------------------------------------------------------------------------


@dataclass
class FetchResult:
    id: str
    url: str
    status: str  # "ok", "blocked", "error"
    detail: str
    chars: int = 0


def fetch_sources(project_dir: Path, script: Script, user_agent: str, client: httpx.Client | None = None) -> list[FetchResult]:
    out_dir = project_dir / SOURCES_DIR
    out_dir.mkdir(exist_ok=True)
    client = client or httpx.Client(timeout=30, follow_redirects=True, headers={"User-Agent": user_agent})
    results, by_url = [], {}
    for src in script.sources:
        if src.url in by_url:  # several claims can share one page
            first = by_url[src.url]
            if first.status == "ok":
                (out_dir / f"{src.id}.txt").write_text((out_dir / f"{first.id}.txt").read_text(encoding="utf-8"), encoding="utf-8")
            results.append(FetchResult(src.id, src.url, first.status, f"same page as {first.id}", first.chars))
            continue
        try:
            resp = client.get(src.url)
            if resp.status_code >= 400:
                res = FetchResult(src.id, src.url, "blocked", f"HTTP {resp.status_code}")
            else:
                if not resp.charset_encoding:
                    resp.encoding = "utf-8"
                text = html_to_text(resp.text)
                head = text.strip()[:2000]
                if len(text.strip()) < MIN_PAGE_CHARS and BOT_CHECK.search(head) or BOT_CHECK.search(head[:300]):
                    res = FetchResult(src.id, src.url, "blocked", "bot check or paywall page, not the article")
                else:
                    (out_dir / f"{src.id}.txt").write_text(text, encoding="utf-8")
                    res = FetchResult(src.id, src.url, "ok", "fetched", len(text))
        except httpx.HTTPError as exc:
            res = FetchResult(src.id, src.url, "error", type(exc).__name__)
        by_url[src.url] = res
        results.append(res)
    (out_dir / INDEX_FILE).write_text(json.dumps([r.__dict__ for r in results], indent=2), encoding="utf-8")
    return results


def load_source_texts(project_dir: Path) -> dict[str, str]:
    out_dir = project_dir / SOURCES_DIR
    if not out_dir.is_dir():
        return {}
    return {p.stem: p.read_text(encoding="utf-8") for p in out_dir.glob("*.txt")}


def fetch_index(project_dir: Path) -> list[dict]:
    path = project_dir / SOURCES_DIR / INDEX_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []


# --- comparing ---------------------------------------------------------------------------


@dataclass(frozen=True)
class CopyMatch:
    scene: int
    source_id: str
    kind: str  # "copied" or "close"
    run: int  # longest run of identical words
    ratio: float
    narration: str


class SourceIndex:
    def __init__(self, text: str):
        self.tokens = words(text)
        self.positions: dict[str, list[int]] = {}
        for i, tok in enumerate(self.tokens):
            if tok not in STOPWORDS:
                self.positions.setdefault(tok, []).append(i)
        self.sentences = [words(s) for s in sentences(text)]
        self.by_word: dict[str, set[int]] = {}
        for n, sent in enumerate(self.sentences):
            for tok in set(sent) - STOPWORDS:
                self.by_word.setdefault(tok, set()).add(n)

    def longest_run(self, toks: list[str]) -> int:
        # Runs are found from content-word anchors, then extended over every word.
        best = 0
        for i, tok in enumerate(toks):
            for j in self.positions.get(tok, ()):
                back = 0
                while i - back - 1 >= 0 and j - back - 1 >= 0 and toks[i - back - 1] == self.tokens[j - back - 1]:
                    back += 1
                k = 0
                while i + k < len(toks) and j + k < len(self.tokens) and toks[i + k] == self.tokens[j + k]:
                    k += 1
                best = max(best, back + k)
        return best

    def closest(self, toks: list[str]) -> float:
        content = set(toks) - STOPWORDS
        counts: dict[int, int] = {}
        for tok in content:
            for n in self.by_word.get(tok, ()):
                counts[n] = counts.get(n, 0) + 1
        candidates = [n for n, c in counts.items() if c >= max(3, len(content) // 3)]
        best = 0.0
        for n in candidates:
            best = max(best, SequenceMatcher(None, toks, self.sentences[n], autojunk=False).ratio())
        return best


def find_copies(script: Script, texts: dict[str, str]) -> list[CopyMatch]:
    """Compare every narration sentence with the sources its scene cites, and with all other
    fetched sources (a copied sentence can come from a page the scene does not cite)."""
    indexes = {sid: SourceIndex(t) for sid, t in texts.items() if t.strip()}
    found: list[CopyMatch] = []
    for scene in script.scenes:
        for sentence in sentences(strip_quotes(scene.narration)):
            toks = words(sentence)
            if len(toks) < MIN_CLOSE_WORDS:
                continue
            worst: CopyMatch | None = None
            for sid, idx in indexes.items():
                run = idx.longest_run(toks)
                ratio = idx.closest(toks)
                kind = "copied" if run >= COPY_RUN else "close" if ratio >= CLOSE_RATIO else ""
                if not kind:
                    continue
                m = CopyMatch(scene.index, sid, kind, run, round(ratio, 2), sentence)
                if worst is None or (m.kind == "copied", m.run, m.ratio) > (worst.kind == "copied", worst.run, worst.ratio):
                    worst = m
            if worst:
                found.append(worst)
    return found
