"""Shared test helpers. Tests approve their own temporary copies of fixture scripts;
that is test setup, not an owner's approval of a real project."""

from __future__ import annotations

import json
from pathlib import Path

from vidforge.approval import approve
from vidforge.project import Project, new_project

FIXTURE = Path(__file__).parent / "fixtures" / "sample_8_scenes" / "script.json"

_SUBJECTS = [
    "a glass jar of blank, unmarked coins on a kitchen table",
    "a small green plant growing from a clay pot",
    "a row of blank, unmarked coin stacks rising in height",
    "two trees of different heights in a garden",
    "an hourglass with blank, unmarked coins falling through it",
    "a wooden drawer with a neat pile of blank, unmarked coins",
    "a staircase made of blank, unmarked coin stacks",
    "a piggy bank on a windowsill in morning light",
]


def _section(i: int, n: int) -> str:
    if i <= 2:
        return "hook"
    if i == n:
        return "payoff"
    if i == n - 1:
        return "uncertainty"
    return "body"
_MOTIONS = ["zoom_in", "pan_right", "zoom_out", "pan_left"]


def long_script(scenes: int = 80) -> dict:
    """A lint-clean script of `scenes` scenes, about 22 words each."""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["topic"] = f"{scenes}-scene reliability test"
    data["scenes"] = [
        {
            "index": i,
            "section": _section(i, scenes),
            # No digits: narration that states a number needs a source.
            "narration": (
                f"Here the picture shows {_SUBJECTS[(i - 1) % len(_SUBJECTS)]}, and the voice "
                "keeps talking for a while so it stays up."
            ),
            "image_prompt": f"{_SUBJECTS[(i - 1) % len(_SUBJECTS)]}, variation {i}",
            "motion": _MOTIONS[(i - 1) % len(_MOTIONS)],
            "claims": [],
        }
        for i in range(1, scenes + 1)
    ]
    words = sum(len(s["narration"].split()) for s in data["scenes"])
    data["target_minutes"] = round(words / 150 + 0.35 * scenes / 60, 2)  # tests' brands speak at 150
    data["central_question"] = {"text": "What does the long test show?", "asked_in_scene": 1,
                                "answered_in_scene": scenes}
    return data


def make_project(settings, data: dict | None = None, *, approved: bool = True, brand: str | None = None) -> Project:
    data = data or json.loads(FIXTURE.read_text(encoding="utf-8"))
    if brand:
        data["brand"] = brand
    project = new_project(settings, data["brand"], data["topic"])
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    if approved:
        approve(settings, project)
    return project


def quiet(_msg) -> None:
    pass


def accept_images(settings, project_id: str) -> None:
    """Stand in for the owner at Gate 2 in tests."""
    from vidforge import review
    from vidforge.pipeline.runner import make_context

    review.accept(make_context(settings, project_id, log=quiet))


def run_to_end(settings, project_id: str, **kwargs):
    """Run the pipeline, accepting the images at Gate 2 if it stops there."""
    from vidforge.pipeline.review import ReviewNeeded
    from vidforge.pipeline.runner import run_pipeline

    try:
        return run_pipeline(settings, project_id, **kwargs)
    except ReviewNeeded:
        accept_images(settings, project_id)
        return run_pipeline(settings, project_id, **kwargs)
