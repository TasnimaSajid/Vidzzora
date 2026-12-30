"""Script quality rules (Spec: "Script quality rules"), checked by `vf lint` where a machine can.

They encode what separated the winning channel from the fading one: a hook tied to the viewer,
one central question asked early and answered late, named evidence, an honest section on what
is disputed, 12 to 15 minutes, sources in the description, no mid-video pitch, the script's own
wording, and variety between videos.
"""

from __future__ import annotations

import re
from difflib import SequenceMatcher

from vidforge.config import SCENE_PAUSE_S
from vidforge.copycheck import CopyMatch, find_copies
from vidforge.lint import ERROR, WARNING, Issue
from vidforge.script import Script

HOOK_TYPES = ("viewer-life", "modern-object")
HOOK_SCENES = (2, 4)
ASK_WITHIN_S = 60
ANSWER_WITHIN_LAST_S = 90
UNCERTAINTY_FROM = 0.6  # the "what we don't know" section sits in the last 40% of the video
PREFERRED_MINUTES = (12, 15)
VARIETY_HISTORY = 2
SAMENESS_HISTORY = 10
SAME_OPENING = 0.6
SAME_TITLE = 0.75

_VAGUE_EVIDENCE = re.compile(
    r"\b(studies (show|suggest|have shown|found)|research (shows|suggests)|experts (say|believe|agree)|"
    r"scientists (believe|say|think)|historians (say|believe|agree)|many believe|it is said)\b",
    re.I,
)
_PITCH = re.compile(
    r"\b(subscribe|sponsor(ed)?|use (my |our )?code|promo code|discount code|link in the description|"
    r"patreon|merch|hit the bell|smash (that|the) like|check out our|this video is brought to you)\b",
    re.I,
)


def scene_starts(script: Script, wpm: float) -> list[float]:
    """Estimated start time of every scene, in seconds."""
    starts, t = [], 0.0
    for scene in script.scenes:
        starts.append(t)
        t += len(scene.narration.split()) / wpm * 60 + SCENE_PAUSE_S
    starts.append(t)  # total
    return starts


def check_hook(script: Script) -> list[Issue]:
    issues = []
    lead = 0
    for scene in script.scenes:
        if scene.section != "hook":
            break
        lead += 1
    lo, hi = HOOK_SCENES
    if not lo <= lead <= hi:
        issues.append(Issue("hook", None, f"the first {lo} to {hi} scenes should be the hook (section \"hook\"); "
                                          f"found {lead}. Tie the topic to the viewer's own life or a modern object "
                                          "before any history"))
    if script.hook_type not in HOOK_TYPES:
        issues.append(Issue("hook", None, f"hook_type must be one of {', '.join(HOOK_TYPES)}"))
    if script.scenes[-1].section != "payoff":
        issues.append(Issue("hook", script.scenes[-1].index,
                            'the last scene should pay the hook off (section "payoff")'))
    return issues


def check_central_question(script: Script, wpm: float) -> list[Issue]:
    q = script.central_question
    if q is None:
        return [Issue("central-question", None, "add central_question: the one question the video answers, "
                                                "with asked_in_scene and answered_in_scene")]
    issues = []
    n = len(script.scenes)
    if not (1 <= q.asked_in_scene <= n and 1 <= q.answered_in_scene <= n):
        return [Issue("central-question", None, f"central_question points at a scene that does not exist (1 to {n})")]
    starts = scene_starts(script, wpm)
    total = starts[-1]
    asked_at = starts[q.asked_in_scene - 1]
    answered_at = starts[q.answered_in_scene - 1]
    if asked_at > ASK_WITHIN_S:
        issues.append(Issue("central-question", q.asked_in_scene,
                            f"the central question is asked at about {asked_at:.0f}s; ask it within the first {ASK_WITHIN_S}s"))
    if answered_at < total - ANSWER_WITHIN_LAST_S:
        issues.append(Issue("central-question", q.answered_in_scene,
                            f"the central question is answered at about {answered_at / 60:.1f} min of {total / 60:.1f}; "
                            f"answer it in the last {ANSWER_WITHIN_LAST_S}s"))
    if q.answered_in_scene <= q.asked_in_scene:
        issues.append(Issue("central-question", None, "the question must be answered after it is asked"))
    return issues


def check_named_evidence(script: Script) -> list[Issue]:
    return [
        Issue("named-evidence", s.index,
              f"vague evidence ({m.group(0)!r}) with no source; say who found it and when, and cite it")
        for s in script.scenes
        if not s.claims and (m := _VAGUE_EVIDENCE.search(s.narration))
    ]


def check_uncertainty(script: Script) -> list[Issue]:
    n = len(script.scenes)
    late = [s for s in script.scenes if s.section == "uncertainty" and s.index >= UNCERTAINTY_FROM * n]
    if late:
        return []
    return [Issue("uncertainty", None, 'add a short section near the end (section "uncertainty") on what is '
                                       "disputed or unproven, presenting disputed accounts as disputed")]


def check_preferred_length(script: Script, wpm: float) -> list[Issue]:
    minutes = scene_starts(script, wpm)[-1] / 60
    lo, hi = PREFERRED_MINUTES
    if lo <= minutes <= hi:
        return []
    return [Issue("length", None, f"about {minutes:.1f} minutes; the default is {lo} to {hi}. "
                                  "Go longer only when the story needs it", WARNING)]


def check_source_details(script: Script) -> list[Issue]:
    missing = [s.id for s in script.sources if not (s.title and (s.publisher or s.url) and s.year)]
    if not missing:
        return []
    return [Issue("sources", None, f"{len(missing)} source(s) lack a title or year for the description's source "
                                   f"list ({', '.join(missing[:8])}{' ...' if len(missing) > 8 else ''})", WARNING)]


def check_no_pitch(script: Script) -> list[Issue]:
    last = script.scenes[-1].index
    return [
        Issue("sales-pitch", s.index, f"no mid-video sales pitch ({m.group(0)!r})")
        for s in script.scenes
        if s.index != last and (m := _PITCH.search(s.narration))
    ]


def check_own_wording(script: Script, source_texts: dict[str, str]) -> list[Issue]:
    issues = []
    for m in find_copies(script, source_texts):
        issues.append(copy_issue(m))
    return issues


def copy_issue(m: CopyMatch) -> Issue:
    if m.kind == "copied":
        return Issue("own-wording", m.scene,
                     f"{m.run} words in a row match source {m.source_id}: \"{m.narration}\". Reword it in your own words",
                     ERROR)
    return Issue("own-wording", m.scene,
                 f"closely follows a sentence in source {m.source_id} ({m.ratio:.0%} alike): \"{m.narration}\"",
                 WARNING)


def _similar(a: str, b: str) -> float:
    return SequenceMatcher(None, a.lower().split(), b.lower().split(), autojunk=False).ratio()


def check_variety(script: Script, previous: list[dict]) -> list[Issue]:
    """Hook type and opening image differ from the brand's previous two videos; topic and title
    are not too close to any of the last ten."""
    issues = []
    recent = previous[:VARIETY_HISTORY]
    if script.hook_type and any(p.get("hook_type") == script.hook_type for p in recent):
        issues.append(Issue("variety", None, f"hook_type {script.hook_type!r} was used in one of the last "
                                             f"{VARIETY_HISTORY} videos; open differently"))
    opening = script.scenes[0].image_prompt
    for p in recent:
        prev_open = ((p.get("scenes") or [{}])[0]).get("image_prompt", "")
        if prev_open and _similar(opening, prev_open) >= SAME_OPENING:
            issues.append(Issue("variety", 1, "the opening image is very like a recent video's opening image"))
            break
    titles = script.youtube.title_options[:1] + [script.topic]
    for p in previous[:SAMENESS_HISTORY]:
        theirs = (p.get("youtube", {}).get("title_options") or [])[:1] + [p.get("topic", "")]
        if any(_similar(a, b) >= SAME_TITLE for a in titles for b in theirs if a and b):
            issues.append(Issue("sameness", None, f"topic or title is very close to an earlier video "
                                                  f"({p.get('topic', '')!r})", WARNING))
            break
    return issues


def quality_rules(wpm: float, previous: list[dict], source_texts: dict[str, str]):
    return [
        check_hook,
        lambda s: check_central_question(s, wpm),
        check_named_evidence,
        check_uncertainty,
        lambda s: check_preferred_length(s, wpm),
        check_source_details,
        check_no_pitch,
        lambda s: check_own_wording(s, source_texts),
        lambda s: check_variety(s, previous),
    ]
