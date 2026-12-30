"""Script rules behind `vf lint` and `vf approve`.

Errors block approval. Warnings are printed but do not block. `lint_script` checks a script on
its own (plus a brand profile when given); `lint_project` also knows the brand's earlier videos.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

from vidforge.brands import Brand, estimate_tokens
from vidforge.script import Script

ERROR, WARNING = "error", "warning"
WORDS_PER_MINUTE = 150
LENGTH_TOLERANCE = 0.10
SCENE_WORDS = (12, 30)
STRUCTURE_HISTORY = 2  # a structure may not repeat within the brand's last two videos

# Things image models cover in fake lettering unless told they are blank.
MARKABLE_OBJECTS = (
    # paper
    "cheque", "check", "paper", "papers", "document", "letter", "envelope", "newspaper", "book",
    "page", "scroll", "papyrus", "parchment", "map", "receipt", "ticket", "card", "certificate",
    "contract", "note", "notebook", "ledger", "banknote", "bill", "invoice", "poster", "flyer",
    "coin", "medal", "stamp", "token",
    "label", "calendar", "diary", "manuscript", "tablet", "coupon",
    # signs
    "sign", "signpost", "signboard", "billboard", "banner", "placard", "plaque", "chalkboard",
    "blackboard", "whiteboard", "noticeboard", "menu", "nameplate",
    # screens
    "screen", "monitor", "laptop", "computer", "phone", "smartphone", "television", "tv",
    "calculator",
)
_OBJECT_RE = re.compile(r"\b(" + "|".join(MARKABLE_OBJECTS) + r")s?\b", re.I)
_BLANK_RE = re.compile(r"\bblank\b", re.I)
_UNMARKED_RE = re.compile(r"\bunmarked\b", re.I)

_ASKS_FOR_TEXT_RE = re.compile(
    r"\b(that (says|reads)|labell?ed|captioned|with the words?|"
    r"lettering|logo|headline|title text|typography)\b|[\"“”]",
    re.I,
)
# The brand profile supplies the look; scene prompts describe subject and action only.
_STYLE_RE = re.compile(
    r"\b(illustration|illustrated|painting|painted|watercolou?r|photorealistic|photograph(ic)?|"
    r"cinematic|in the style of|style|palette|render(ed|ing)?|[48]k|hdr|editorial|"
    r"cross-?hatch(ed|ing)?|sepia|ink and wash|mid-century)\b",
    re.I,
)
# Two capitalised words in a row inside a prompt are usually a person's name.
_NAME_RE = re.compile(r"(?<![.!?]\s)(?<!^)\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b")
_LIKENESS_RE = re.compile(r"\b(portrait of|likeness|celebrity|famous)\b", re.I)
# Narration that states a number, amount or date needs a source.
_NUMBER_RE = re.compile(
    r"\d|\$|£|€|\b(hundred|thousand|million|billion|trillion|percent|per cent|half|twice|"
    r"double|triple|quarter)\b",
    re.I,
)
# Money brand: storytelling and mechanisms, never instructions on what to do with money.
_ADVICE_RE = re.compile(
    r"\b(you should (buy|sell|invest|put|move|open|get)|you need to (buy|invest)|"
    r"buy (this|these|now|today)|sell (now|today)|invest in\b|put your money|"
    r"(best|top) (stocks?|funds?|investments?) to|financial advice|start investing (now|today))",
    re.I,
)


@dataclass(frozen=True)
class Issue:
    rule: str
    scene: int | None
    message: str
    severity: str = ERROR

    def __str__(self) -> str:
        where = f"scene {self.scene}" if self.scene is not None else "script"
        tag = "" if self.severity == ERROR else " (warning)"
        return f"[{self.rule}]{tag} {where}: {self.message}"


def errors(issues: list[Issue]) -> list[Issue]:
    return [i for i in issues if i.severity == ERROR]


def _words(text: str) -> int:
    return len(text.split())


# --- length ----------------------------------------------------------------------------


def check_length(script: Script, wpm: float = WORDS_PER_MINUTE, measured: bool = False,
                 minimum_minutes: float | None = None) -> list[Issue]:
    """Estimated narration time from the voice's measured words a minute, against the target
    (within 10 percent) and, for real brands, an 8-minute floor."""
    from vidforge.pacing import estimate_seconds

    minutes = estimate_seconds(script, wpm) / 60
    words = script.word_count
    rate = f"{wpm:.0f} words a minute{'' if measured else ' (not measured)'}"
    issues = []
    low, high = script.target_minutes * (1 - LENGTH_TOLERANCE), script.target_minutes * (1 + LENGTH_TOLERANCE)
    if not low <= minutes <= high:
        # words that would hit the target at this rate, allowing for the scene pauses
        pauses = 0.35 * len(script.scenes) / 60
        need_lo = max(0, (low - pauses) * wpm)
        need_hi = max(0, (high - pauses) * wpm)
        issues.append(Issue(
            "length", None,
            f"about {minutes:.1f} minutes ({words} words at {rate}); {script.target_minutes:g} minutes "
            f"needs about {need_lo:.0f} to {need_hi:.0f} words",
        ))
    if minimum_minutes is not None and minutes < minimum_minutes:
        issues.append(Issue(
            "length", None, f"about {minutes:.1f} minutes of narration; the minimum is {minimum_minutes:g} minutes",
        ))
    if not measured and minimum_minutes is not None:
        issues.append(Issue(
            "length", None, "this voice and speed have not been measured; run `vf measure-voice` "
            "so lint can size the script accurately", WARNING,
        ))
    return issues


def check_scene_size(script: Script) -> list[Issue]:
    lo, hi = SCENE_WORDS
    return [
        Issue(
            "scene-size",
            s.index,
            f"{_words(s.narration)} words of narration; keep each scene between {lo} and {hi} "
            "so a new image appears every 5 to 12 seconds",
        )
        for s in script.scenes
        if not lo <= _words(s.narration) <= hi
    ]


# --- image prompts ---------------------------------------------------------------------


def check_blank_objects(script: Script) -> list[Issue]:
    issues = []
    for scene in script.scenes:
        found = sorted({m.group(1).lower() for m in _OBJECT_RE.finditer(scene.image_prompt)})
        if not found:
            continue
        if _BLANK_RE.search(scene.image_prompt) and _UNMARKED_RE.search(scene.image_prompt):
            continue
        issues.append(
            Issue(
                "blank-objects",
                scene.index,
                f"image prompt mentions {', '.join(found)}; describe paper objects, signs and "
                'screens as "blank" and "unmarked" (for example "a blank, unmarked card"), '
                "or the model will draw fake writing on them",
            )
        )
    return issues


def check_no_text_requests(script: Script) -> list[Issue]:
    return [
        Issue(
            "no-text",
            scene.index,
            f"image prompt asks for text or lettering ({m.group(0)!r}); prompts describe the "
            "subject and action only",
        )
        for scene in script.scenes
        if (m := _ASKS_FOR_TEXT_RE.search(scene.image_prompt))
    ]


def check_prompt_style(script: Script) -> list[Issue]:
    return [
        Issue(
            "prompt-style",
            scene.index,
            f"image prompt sets a look ({m.group(0)!r}); the brand profile adds the style, so "
            "describe only the subject and the action",
        )
        for scene in script.scenes
        if (m := _STYLE_RE.search(scene.image_prompt))
    ]


# The free picture model reads about 75 tokens in all, and the style lead takes 13 to 25 of
# them, so a scene prompt past this many is cut short: whatever comes last is never drawn.
PROMPT_TOKENS = 55


def check_prompt_length(script: Script) -> list[Issue]:
    return [
        Issue(
            "prompt-length",
            scene.index,
            f"image prompt is about {n} tokens; the free picture model reads about {PROMPT_TOKENS} "
            "after the style lead and drops the rest. Put the subject and its action first and cut "
            "the mood words and repeated descriptions",
            WARNING,
        )
        for scene in script.scenes
        if scene.visual == "ai_image" and (n := estimate_tokens(scene.image_prompt)) > PROMPT_TOKENS
    ]


def check_real_people(script: Script) -> list[Issue]:
    issues = []
    for scene in script.scenes:
        if m := _LIKENESS_RE.search(scene.image_prompt):
            issues.append(
                Issue(
                    "real-people",
                    scene.index,
                    f"image prompt asks for a real person's likeness ({m.group(0)!r}); describe an "
                    'anonymous figure instead, for example "a man in his forties"',
                )
            )
        elif m := _NAME_RE.search(scene.image_prompt):
            # Could be a person or a place ("Great Pyramid"), so it only warns.
            issues.append(
                Issue(
                    "real-people",
                    scene.index,
                    f"image prompt contains a proper name ({m.group(0)!r}); if it is a person, "
                    "describe an anonymous figure instead",
                    WARNING,
                )
            )
    return issues


def check_motion_variety(script: Script) -> list[Issue]:
    issues = []
    scenes = script.scenes
    for a, b, c in zip(scenes, scenes[1:], scenes[2:]):
        if a.motion == b.motion == c.motion:
            issues.append(
                Issue("motion", c.index, f"{c.motion} is used three scenes in a row; vary the motion")
            )
    return issues


# --- sources ---------------------------------------------------------------------------


def check_sources(script: Script) -> list[Issue]:
    issues = []
    for scene in script.scenes:
        if not scene.claims and (m := _NUMBER_RE.search(scene.narration)):
            issues.append(
                Issue(
                    "sources",
                    scene.index,
                    f"narration states a number, amount or date ({m.group(0)!r}) but cites no "
                    "source; add the claim to `sources` and list its id in `claims`",
                )
            )
    for src in script.sources:
        if not re.match(r"https?://\S+\.\S+", src.url):
            issues.append(Issue("sources", None, f"source {src.id} has no usable URL ({src.url!r})"))
    cited = {c for s in script.scenes for c in s.claims}
    for src in script.sources:
        if src.id not in cited:
            issues.append(Issue("sources", None, f"source {src.id} is not cited by any scene", WARNING))
    unchecked = [s.id for s in script.sources if not s.checked]
    if unchecked:
        issues.append(
            Issue(
                "sources",
                None,
                f"{len(unchecked)} source(s) not yet checked by the owner ({', '.join(unchecked[:8])}"
                f"{' ...' if len(unchecked) > 8 else ''}); `vf approve` refuses until all are checked",
                WARNING,
            )
        )
    return issues


# --- brand rules -----------------------------------------------------------------------


def brand_rules(brand: Brand, previous_structures: list[str]) -> list[Callable[[Script], list[Issue]]]:
    def structure(script: Script) -> list[Issue]:
        issues = []
        allowed = brand.writing.structures
        if allowed and script.structure not in allowed:
            issues.append(
                Issue("structure", None, f"{script.structure!r} is not a {brand.id} structure; use one of "
                      + ", ".join(allowed))
            )
        recent = previous_structures[:STRUCTURE_HISTORY]
        if script.structure in recent:
            issues.append(
                Issue("structure", None, f"{script.structure!r} was used in one of the last "
                      f"{STRUCTURE_HISTORY} {brand.id} videos; pick a different structure")
            )
        return issues

    def banned(script: Script) -> list[Issue]:
        issues = []
        for scene in script.scenes:
            for phrase in brand.writing.banned_phrases:
                if phrase.lower() in scene.narration.lower():
                    issues.append(Issue("banned-phrase", scene.index, f"uses the banned phrase {phrase!r}"))
        return issues

    def advice(script: Script) -> list[Issue]:
        if not brand.writing.flag_advice:
            return []
        return [
            Issue(
                "advice",
                scene.index,
                f"reads like financial advice ({m.group(0)!r}); explain what happened and why, "
                "never tell viewers what to do with their money",
            )
            for scene in script.scenes
            if (m := _ADVICE_RE.search(scene.narration))
        ]

    def brand_match(script: Script) -> list[Issue]:
        issues = []
        if script.brand != brand.id:
            issues.append(Issue("brand", None, f"script says brand {script.brand!r}, project is {brand.id!r}"))
        if script.language != brand.language:
            issues.append(Issue("language", None, f"script is {script.language!r}, brand is {brand.language!r}"))
        return issues

    return [brand_match, structure, banned, advice]


SCRIPT_RULES = (
    check_length,
    check_scene_size,
    check_blank_objects,
    check_no_text_requests,
    check_prompt_style,
    check_real_people,
    check_prompt_length,
    check_motion_variety,
    check_sources,
)
IMAGE_PROMPT_RULES = (
    check_blank_objects, check_no_text_requests, check_prompt_style, check_real_people, check_prompt_length,
)


def _as_previous(previous) -> list[dict]:
    """Earlier videos as script dicts, newest first. Plain strings are structures (older callers)."""
    return [{"structure": p} if isinstance(p, str) else p for p in (previous or [])]


def lint_script(
    script: Script,
    brand: Brand | None = None,
    previous_structures: list | None = None,
    voice_speed: float | None = None,
    minimum_minutes: float | None = None,
    source_texts: dict[str, str] | None = None,
) -> list[Issue]:
    """All rules. With a brand: length from the voice's measured rate, the 8-minute floor, the
    brand's writing rules and the script quality rules (hook, central question, evidence,
    uncertainty, pitch, own wording against `source_texts`, variety against earlier videos)."""
    rules = [r for r in SCRIPT_RULES if r is not check_length]
    if brand is not None:
        from vidforge.pacing import MIN_MINUTES, pace_for
        from vidforge.quality import quality_rules

        previous = _as_previous(previous_structures)
        pace = pace_for(brand.voice, voice_speed)
        floor = MIN_MINUTES if minimum_minutes is None else minimum_minutes
        rules.append(lambda s: check_length(s, pace.wpm, pace.measured, floor))
        rules += brand_rules(brand, [p.get("structure", "") for p in previous])
        rules += quality_rules(pace.wpm, previous, source_texts or {})
    else:
        rules.append(check_length)
    return [issue for rule in rules for issue in rule(script)]


def lint_image_prompt(script: Script, index: int) -> list[Issue]:
    """Image-prompt rules for one scene (used when a prompt is replaced by `vf regen-image`)."""
    one = script.model_copy(update={"scenes": [s for s in script.scenes if s.index == index]})
    return [issue for rule in IMAGE_PROMPT_RULES for issue in rule(one)]


def lint_project(settings, project) -> list[Issue]:
    """Lint a project's script with its brand, the brand's earlier videos and the fetched text
    of its sources (for the copying check)."""
    from vidforge.brands import load_brand
    from vidforge.copycheck import load_source_texts
    from vidforge.script import load_script

    script = load_script(project.dir)
    brand = load_brand(settings, script.brand)
    speed = project.meta.get("voice_speed")
    return lint_script(
        script, brand, previous_scripts(settings, project.id, script.brand),
        voice_speed=float(speed) if speed is not None else None,
        minimum_minutes=settings.min_script_minutes,
        source_texts=load_source_texts(project.dir),
    )


def previous_structures(settings, project_id: str, brand_id: str) -> list[str]:
    return [p.get("structure", "") for p in previous_scripts(settings, project_id, brand_id)]


def previous_scripts(settings, project_id: str, brand_id: str) -> list[dict]:
    """The brand's earlier approved scripts, newest first. Read from the project folders, which
    hold the scripts, so projects never registered in the database count too."""
    import json

    def read(path):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return None

    projects = []
    for folder in settings.projects_dir.glob("*/"):
        meta = read(folder / "project.json")
        if meta:
            projects.append((meta.get("created_at", ""), folder.name, meta.get("brand"), folder))
    current = next((p for p in projects if p[1] == project_id), None)
    out = []
    for created, pid, brand, folder in sorted(projects, reverse=True):
        if pid == project_id or brand != brand_id:
            continue
        if current is not None and (created, pid) >= (current[0], current[1]):
            continue
        script = read(folder / "script.json")
        if script and script.get("approval", {}).get("approved"):
            out.append(script)
    return out
