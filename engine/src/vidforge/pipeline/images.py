"""Stage 4. One image per scene, a few requests at a time. This is the only stage that can
spend money or quota, so it checks approval itself and goes through the ledger."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

from vidforge import state
from vidforge.brands import compose_image_prompt
from vidforge.budget import check_budget
from vidforge.ledger import generate_image_logged
from vidforge.pipeline import PipelineError, PipelinePaused, RunContext
from vidforge.pipeline import slides as slides_stage
from vidforge.project import content_hash
from vidforge.providers import CLOUDFLARE_PROVIDERS, get_image
from vidforge.providers.base import ProviderError, QuotaExceeded
from vidforge.providers.image.util import fit_to
from vidforge.render import cards
from vidforge.render.finish import apply_finish, finish_key
from vidforge.render.stickman import figure_key, split_prompt

GIVE_UP_AFTER = 2
DIAGRAM_HINT = "clean explanatory diagram, simple flat shapes connected by arrows, plenty of empty space"


def provider_name(ctx: RunContext) -> str:
    """--fake wins, then VF_IMAGE_PROVIDER, then the brand profile, then the default."""
    if ctx.fake:
        return "fake_image"
    return ctx.settings.image_provider_override or ctx.brand.image.provider or ctx.settings.image_provider


def card_key(ctx: RunContext, scene) -> str | None:
    """Cache key when this scene's picture is drawn locally, else None (the image model makes it)."""
    if slides_stage.enabled(ctx):
        return slides_stage.still_key(ctx, scene)
    source = (scene.visual_source or "").strip()
    if not source or ctx.fake and scene.visual == "cover":
        return None
    if scene.visual == "code" or (scene.visual == "cover" and source.startswith("https://")):
        return content_hash("card", cards.CARD_RECIPE, scene.visual, source, *ctx.video_size)
    return None


def make_card(ctx: RunContext, scene) -> bool:
    """Draw a code slide or a framed cover. False means: use the image model instead."""
    key = card_key(ctx, scene)
    if key is None:
        return False
    out = ctx.project.image(scene.index)
    if not ctx.cache.is_fresh(out, key):
        if slides_stage.enabled(ctx):
            slides_stage.draw_still(ctx, scene, out)
        elif scene.visual == "code":
            font = ctx.settings.resource_dir("fonts") / cards.MONO_FONT
            cards.render_code_card(slides_stage.code_text(scene.visual_source), ctx.video_size, font, out)
        else:
            try:
                cards.render_cover_card(cards.fetch_cover(scene.visual_source.strip()), ctx.video_size, out)
            except cards.CardError as exc:
                ctx.log(f"  images: scene {scene.index} cover not used ({exc}); drawing a picture instead")
                return False
        ctx.cache.mark(out, key)
        how = f"{slides_stage.spec_for(ctx, scene)['kind']} slide" if slides_stage.enabled(ctx) else scene.visual
        ctx.log(f"  images: scene {scene.index} drawn locally ({how})")
    ctx.scene_state(scene.index, prompt_hash=key, image_path=ctx.project.rel(out))
    return True


def figures_for(ctx: RunContext, image_prompt: str) -> str:
    """The stick figures the engine draws for this prompt; empty unless the brand draws them."""
    return split_prompt(image_prompt)[1] if ctx.brand.image.characters == "stickman" else ""


def scene_figures(ctx: RunContext, index: int) -> str:
    scene = next((s for s in ctx.script.scenes if s.index == index), None)
    return figures_for(ctx, scene.image_prompt) if scene is not None and scene.visual != "diagram" else ""


def plan(ctx: RunContext) -> list[tuple[int, str, str]]:
    """(scene index, full prompt, cache key) for every scene."""
    name = provider_name(ctx)
    provider = get_image(name, ctx.settings)
    out = []
    for scene in ctx.script.scenes:
        direction = DIAGRAM_HINT if scene.visual == "diagram" else ctx.brand.image.direction
        hint = ", ".join(h for h in (direction, provider.prompt_hint) if h)
        prompt = compose_image_prompt(
            ctx.brand, scene.image_prompt, hint, getattr(provider, "prompt_token_budget", None)
        )
        key = content_hash("image", name, prompt, ctx.brand.image.seed, *ctx.video_size,
                           *finish_key(ctx.brand.image.finish), *figure_key(scene_figures(ctx, scene.index)))
        out.append((scene.index, prompt, key))
    return out


def source_key(ctx: RunContext, name: str, prompt: str) -> str:
    """Cache key of what the model returned for a prompt: the same whatever finish is on."""
    return content_hash("image-source", name, prompt, ctx.brand.image.seed, *ctx.video_size)


def find_original(image: Path) -> Path | None:
    """The provider's own picture kept next to `image` (scene_001_original.png), if any."""
    return next(iter(sorted(image.parent.glob(f"{image.stem}_original.*"))), None)


def refinish(
    ctx: RunContext, original: Path, out: Path, size: tuple[int, int] | None = None, prompt: str = "",
    figures: str = "",
) -> None:
    """Make the picture again from the kept original: fit to the video size (or `size`),
    then the brand's finish. No request, no cost."""
    with Image.open(original) as img:
        fit_to(img.convert("RGB"), *(size or ctx.video_size)).save(out, "PNG")
    apply_finish(out, ctx.brand.image.finish, prompt, figures)


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    name = provider_name(ctx)
    provider = get_image(name, ctx.settings)
    todo = []
    local = {s.index for s in ctx.script.scenes if make_card(ctx, s)}
    for i, prompt, key in plan(ctx):
        if i in local:
            continue
        out = ctx.project.image(i)
        if ctx.cache.is_fresh(out, key):
            ctx.scene_state(i, prompt_hash=key, image_path=ctx.project.rel(out))
            continue
        # The process may have died after an image was paid for and saved but before the
        # cache was updated. The ledger remembers it, so it is adopted, not requested again.
        if out.exists() and state.paid_result_recorded(ctx.settings, ctx.project.id, i, key):
            ctx.cache.mark(out, key)
            ctx.scene_state(i, prompt_hash=key, image_path=ctx.project.rel(out))
            ctx.log(f"  images: scene {i} recovered from the ledger, not requested again")
            continue
        # The finish changed but the prompt did not: start again from the kept original.
        original = find_original(out)
        if original is not None and ctx.cache.is_fresh(original, source_key(ctx, name, prompt)):
            refinish(ctx, original, out, prompt=prompt, figures=scene_figures(ctx, i))
            ctx.cache.mark(out, key)
            ctx.scene_state(i, prompt_hash=key, image_path=ctx.project.rel(out))
            ctx.log(f"  images: scene {i} finished again from the kept picture, not requested again")
            continue
        todo.append((i, prompt, key))
    total = len(ctx.script.scenes)
    if not todo:
        ctx.log(f"  images: all {total} cached")
        return

    # Estimate first.
    if name in CLOUDFLARE_PROVIDERS:
        per = getattr(provider, "neurons_per_image", 0.0)
        ctx.log(
            f"  images: {len(todo)} to generate with {name}, {len(todo) * per:,.1f} Neurons "
            f"at {per:g} each"
        )
    else:
        ctx.log(
            f"  images: {len(todo)} to generate with {name}, "
            f"${len(todo) * provider.price_per_image_usd:.4f} at ${provider.price_per_image_usd:.4f} each"
        )

    if not ctx.allow_over_budget:
        check_budget(ctx.settings, ctx.project.id, len(todo) * provider.price_per_image_usd)

    stop = threading.Event()
    quota: list[QuotaExceeded] = []
    failures: list[str] = []
    done: list[int] = []
    lock = threading.Lock()
    width, height = ctx.video_size
    user = ctx.project.user

    def work(index: int, prompt: str, key: str) -> None:
        if stop.is_set():
            return
        out = ctx.project.image(index)
        try:
            generate_image_logged(
                ctx.settings, provider, prompt=prompt, width=width, height=height, out_path=out,
                seed=ctx.brand.image.seed, user=user, project_id=ctx.project.id, scene_index=index,
                note=f"scene {index}", content_key=key,
            )
        except QuotaExceeded as exc:
            stop.set()  # the real stop signal: no further requests today
            with lock:
                quota.append(exc)
            return
        except ProviderError as exc:
            with lock:
                failures.append(f"scene {index}: {exc}")
                # Two scenes failed after their retries and none worked: the provider is
                # down or unreachable, so stop instead of failing every scene slowly.
                if len(failures) >= GIVE_UP_AFTER and not done:
                    stop.set()
            return
        apply_finish(out, ctx.brand.image.finish, prompt, scene_figures(ctx, index))
        with lock:
            done.append(index)
        original = find_original(out)
        if original is not None:
            ctx.cache.mark(original, source_key(ctx, name, prompt))
        ctx.cache.mark(out, key)
        ctx.scene_state(index, prompt_hash=key, image_path=ctx.project.rel(out))
        ctx.log(f"  images: scene {index}/{total}")

    workers = min(ctx.settings.image_concurrency, getattr(provider, "max_concurrency", 64))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for f in [pool.submit(work, *item) for item in todo]:
            f.result()

    if quota:
        raise PipelinePaused(
            f"{quota[0]} Run `vf run {ctx.project.id}` again after the reset; finished images are kept."
        )
    if failures and not done and stop.is_set():
        raise PipelineError(
            f"the image service ({name}) is not answering: {failures[0].split(': ', 1)[-1]}. "
            "Check the internet connection and try again; finished work is kept"
        )
    if failures:
        raise PipelineError("image generation failed for " + "; ".join(sorted(failures)))
