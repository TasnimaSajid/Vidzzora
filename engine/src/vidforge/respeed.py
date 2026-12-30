"""`vf respeed`: re-render an approved project at a different voice speed.

The script and the images stay as they are. The new speed is stored in the project's
project.json (so later runs keep it), then the pipeline re-voices every scene, re-times the
clips and captions, and re-encodes. The images are reused: if any image would have to be
generated, it refuses before spending anything.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass

from vidforge.config import Settings
from vidforge.pacing import estimate_seconds, narration_seconds, pace_for
from vidforge.pipeline import PipelineError, images
from vidforge.pipeline.runner import make_context, run_pipeline
from vidforge.project import PROJECT_FILE

MIN_SPEED, MAX_SPEED = 0.7, 1.4


class RespeedRefused(PipelineError):
    pass


@dataclass(frozen=True)
class RespeedResult:
    old_speed: float
    new_speed: float
    old_seconds: float | None
    new_seconds: float
    estimated_seconds: float


def set_speed(project, speed: float | None) -> None:
    meta = project.meta
    if speed is None:
        meta.pop("voice_speed", None)
    else:
        meta["voice_speed"] = speed
    (project.dir / PROJECT_FILE).write_text(json.dumps(meta, indent=2), encoding="utf-8")


def respeed(
    settings: Settings, project_id: str, speed: float, *, fake: bool = False, log: Callable[[str], None] = print
) -> RespeedResult:
    if not MIN_SPEED <= speed <= MAX_SPEED:
        raise RespeedRefused(f"speed must be between {MIN_SPEED} and {MAX_SPEED}")
    ctx = make_context(settings, project_id, fake=fake, log=log)
    ctx.require_approved()
    old_speed = ctx.voice_speed
    old_seconds = narration_seconds(ctx.project.dir)

    # Never generate images here: every scene's picture must already be in place.
    missing = [i for i, _p, key in images.plan(ctx) if not ctx.cache.is_fresh(ctx.project.image(i), key)]
    if missing:
        raise RespeedRefused(
            f"{len(missing)} scene image(s) are missing or out of date (first: scene {missing[0]}); "
            "respeed only re-voices and re-renders. Run `vf run` first."
        )

    set_speed(ctx.project, None if speed == ctx.brand.voice.speed else speed)
    estimated = estimate_seconds(ctx.script, pace_for(ctx.brand.voice, speed).wpm)
    log(f"respeed: voice speed {old_speed:g} -> {speed:g}")
    run_pipeline(settings, project_id, fake=fake, log=log)
    new_seconds = narration_seconds(ctx.project.dir) or 0.0
    return RespeedResult(old_speed, speed, old_seconds, new_seconds, estimated)
