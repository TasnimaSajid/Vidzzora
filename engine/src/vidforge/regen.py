"""`vf regen-image`: generate one scene's image again, optionally with a new prompt.

Paid like any image, so it needs an approved script and goes through the ledger. Every
earlier version is kept in images/history/. At most 3 regenerations per scene without
--force.
"""

from __future__ import annotations

import shutil
from collections.abc import Callable
from datetime import datetime, timezone

from vidforge import state
from vidforge.budget import check_budget
from vidforge.config import Settings
from vidforge.ledger import generate_image_logged
from vidforge.render.finish import apply_finish
from vidforge.lint import errors, lint_image_prompt
from vidforge.pipeline import PipelineError, PipelinePaused, images, upscale
from vidforge.pipeline.runner import make_context
from vidforge.providers.base import QuotaExceeded
from vidforge.script import save_script

MAX_REGENERATIONS = 3


class RegenRefused(PipelineError):
    pass


def regen_image(
    settings: Settings,
    project_id: str,
    index: int,
    *,
    prompt: str | None = None,
    force: bool = False,
    fake: bool = False,
    allow_over_budget: bool = False,
    log: Callable[[str], None] = print,
) -> int:
    """Regenerate scene `index`. Returns how many times this scene has now been regenerated."""
    from vidforge import review

    ctx = make_context(settings, project_id, fake=fake, allow_over_budget=allow_over_budget, log=log)
    ctx.require_approved()
    state.register_project(settings, ctx.project)
    settings = ctx.settings  # the user's own image account, when they connected one
    scene = next((s for s in ctx.script.scenes if s.index == index), None)
    if scene is None:
        raise RegenRefused(f"there is no scene {index}; the script has {len(ctx.script.scenes)} scenes")

    done = state.regen_count(settings, project_id, index)
    if done >= MAX_REGENERATIONS and not force:
        raise RegenRefused(
            f"scene {index} has been regenerated {done} times already; use --force for more"
        )

    if prompt is not None:
        prompt = " ".join(prompt.split())
        updated = ctx.script.model_copy(deep=True)
        next(s for s in updated.scenes if s.index == index).image_prompt = prompt
        problems = errors(lint_image_prompt(updated, index))
        if problems:
            raise RegenRefused("; ".join(str(p) for p in problems))
        # Only the picture changes, so the owner's approval of the words still stands.
        save_script(ctx.project.dir, updated)
        ctx = make_context(settings, project_id, fake=fake, allow_over_budget=allow_over_budget, log=log)
        log(f"scene {index}: new image prompt saved to script.json")

    if prompt is None and images.card_key(ctx, scene) is not None:
        scene = next(s for s in ctx.script.scenes if s.index == index)
        ctx.project.image(index).unlink(missing_ok=True)
        if images.make_card(ctx, scene):
            log(f"scene {index}: drawn again locally")
            review.write_review(ctx)
            return done

    name = images.provider_name(ctx)
    provider = images.get_image(name, settings)
    if not ctx.allow_over_budget:
        check_budget(settings, project_id, provider.price_per_image_usd)

    _, full_prompt, key = next(item for item in images.plan(ctx) if item[0] == index)
    out = ctx.project.image(index)
    _archive(out)
    width, height = ctx.video_size
    try:
        generate_image_logged(
            settings, provider, prompt=full_prompt, width=width, height=height, out_path=out,
            seed=ctx.brand.image.seed, user=ctx.project.user, project_id=project_id, scene_index=index,
            note=f"regen scene {index}", content_key=key,
        )
    except QuotaExceeded as exc:
        raise PipelinePaused(str(exc)) from exc
    apply_finish(out, ctx.brand.image.finish, full_prompt, images.scene_figures(ctx, index))
    original = images.find_original(out)
    if original is not None:
        ctx.cache.mark(original, images.source_key(ctx, name, full_prompt))
    ctx.cache.mark(out, key)
    count = done + 1
    ctx.scene_state(index, prompt_hash=key, image_path=ctx.project.rel(out), regen_count=count)
    log(f"scene {index}: new image from {name} (regeneration {count})")

    if upscale.enabled(ctx):
        upscale.run(ctx)  # only this scene's image changed, so only it is upscaled again
    review.write_review(ctx)
    log(f"contact sheet updated: {ctx.project.dir / review.REVIEW_FILE}")
    return count


def _archive(image) -> None:
    """Keep the previous version: images have no seed, so it could never be made again."""
    if not image.exists():
        return
    history = image.parent / "history"
    history.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%f")
    for path in (image, *image.parent.glob(f"{image.stem}_original.*")):
        shutil.copy2(path, history / f"{path.stem}_{stamp}{path.suffix}")

