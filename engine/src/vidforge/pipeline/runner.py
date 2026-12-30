"""Runs the stages in order and records each one in the database.

Every stage skips work whose inputs have not changed, so running again after a crash or
a closed laptop lid continues from the first incomplete piece of work.
"""

from __future__ import annotations

from collections.abc import Callable

from vidforge import image_accounts, state
from vidforge.brands import load_brand
from vidforge.config import Settings
from vidforge.models import (
    P_APPROVED,
    P_FAILED,
    P_PAUSED,
    P_QA_FAILED,
    P_RENDERED,
    P_RENDERING,
    P_REVIEW,
    S_DONE,
    S_FAILED,
    S_INTERRUPTED,
    S_PAUSED,
)
from vidforge.pipeline import (
    PipelineError,
    PipelinePaused,
    RunContext,
    assemble,
    captions,
    clips,
    images,
    package,
    qa,
    review,
    upscale,
    voice,
)
from vidforge.project import get_project
from vidforge.script import load_script

STAGES: list[tuple[str, Callable[[RunContext], None]]] = [
    ("voice", voice.run),
    ("images", images.run),
    ("upscale", upscale.run),
    ("review", review.run),
    ("captions", captions.run),
    ("clips", clips.run),
    ("assemble", assemble.run),
    ("package", package.run),
    ("qa", qa.run),
]
STAGE_NAMES = [name for name, _ in STAGES]


FALLBACK_BRAND = "studio-default"


def project_brand(settings: Settings, project, brand_id: str):
    """The brand profile, with the look and voice a project carries in project.json applied
    on top. The web app sends those with each script, so a style preset made there works
    without a YAML file of its own."""
    try:
        brand = load_brand(settings, brand_id)
    except FileNotFoundError:
        brand = load_brand(settings, FALLBACK_BRAND).model_copy(update={"id": brand_id})
    style = project.meta.get("style") or {}
    brand = brand.model_copy(deep=True)
    if style.get("voice_id"):
        brand.voice.voice_id = str(style["voice_id"])
    if style.get("image_style"):
        brand.image.style_prefix = " ".join(str(style["image_style"]).split())
    # Projects sent by the web app upscale only when Real-ESRGAN is installed. From the
    # terminal a brand that asks for it still fails clearly without the tool.
    if style and not settings.upscaler_path.exists():
        brand.image.upscale.enabled = False
    return brand


def make_context(
    settings: Settings,
    project_id: str,
    *,
    fake: bool = False,
    allow_over_budget: bool = False,
    log: Callable[[str], None] = print,
) -> RunContext:
    project = get_project(settings, project_id)
    script = load_script(project.dir)
    brand = project_brand(settings, project, script.brand)
    settings = image_accounts.settings_for(settings, project.user, brand.image.provider)
    return RunContext(
        settings=settings, project=project, script=script, brand=brand, fake=fake,
        allow_over_budget=allow_over_budget, log=log,
    )


def run_pipeline(
    settings: Settings,
    project_id: str,
    *,
    until: str | None = None,
    fake: bool = False,
    allow_over_budget: bool = False,
    log: Callable[[str], None] = print,
) -> RunContext:
    if until is not None and until not in STAGE_NAMES:
        raise PipelineError(f"unknown stage {until!r}; stages are: {', '.join(STAGE_NAMES)}")
    ctx = make_context(settings, project_id, fake=fake, allow_over_budget=allow_over_budget, log=log)
    state.register_project(settings, ctx.project)
    ctx.require_approved()

    if state.close_interrupted(settings, project_id):
        log("resuming: the last run stopped before it finished")
    state.set_project_status(settings, project_id, P_RENDERING)
    state.trim_scenes(settings, project_id, len(ctx.script.scenes))

    for name, stage in STAGES:
        log(f"{name}{' (fake)' if fake and name in ('voice', 'images') else ''}")
        run_id = state.start_stage(settings, project_id, name)
        try:
            stage(ctx)
        except PipelinePaused as exc:
            state.finish_stage(settings, run_id, S_PAUSED, str(exc))
            waiting = isinstance(exc, review.ReviewNeeded)
            state.set_project_status(settings, project_id, P_REVIEW if waiting else P_PAUSED)
            raise
        except KeyboardInterrupt:
            state.finish_stage(settings, run_id, S_INTERRUPTED, "interrupted by the user")
            state.set_project_status(settings, project_id, P_PAUSED)
            raise
        except Exception as exc:
            state.finish_stage(settings, run_id, S_FAILED, f"{type(exc).__name__}: {exc}")
            state.set_project_status(
                settings, project_id, P_QA_FAILED if isinstance(exc, qa.QAFailed) else P_FAILED
            )
            raise
        state.finish_stage(settings, run_id, S_DONE)
        if name == until:
            break
    finished = until is None or until == STAGE_NAMES[-1]
    state.set_project_status(settings, project_id, P_RENDERED if finished else P_APPROVED)
    return ctx
