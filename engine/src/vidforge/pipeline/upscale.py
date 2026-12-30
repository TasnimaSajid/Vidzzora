"""Optional stage between images and clips: sharpen each still with Real-ESRGAN.
Switched on per brand (`image.upscale.enabled`). Free and local."""

from __future__ import annotations

import os
from pathlib import Path

from vidforge.pipeline import PipelineError, RunContext
from vidforge.project import content_hash, file_hash
from vidforge.render import upscale as up

UPSCALE_RECIPE = 2


def enabled(ctx: RunContext) -> bool:
    """Dry runs skip it: there is nothing to sharpen in a placeholder image."""
    return ctx.brand.image.upscale.enabled and not ctx.fake


def source_image(ctx: RunContext, index: int) -> Path:
    """Upscale what the model returned, not the copy that was already resized to 1080p.
    When the brand finishes its pictures (storybook), the finished 1080p picture is sharpened
    instead, so the sharpened still keeps the finish's brightness and colour. (Sharpening the
    original first and finishing afterwards was measured at 0.8/255 mean difference, December
    2026, so the extra resize costs no visible detail.) The same when the engine draws stickmen
    on the picture, which the original does not have."""
    image = ctx.project.image(index)
    if ctx.brand.image.finish != "none" or ctx.brand.image.characters != "model":
        return image
    for ext in (".jpg", ".png"):
        original = image.with_name(f"{image.stem}_original{ext}")
        if original.exists():
            return original
    return image


def tool(ctx: RunContext) -> tuple[str, Path] | None:
    """The sharpener to use: ("onnx", model) on the CPU when the model is there, else
    ("vulkan", exe) when the GPU build is installed and runs on this system, else None."""
    model = ctx.settings.onnx_upscaler_path
    if model.exists():
        return "onnx", model
    exe = ctx.settings.upscaler_path
    if exe.exists() and (exe.suffix.lower() != ".exe" or os.name == "nt"):
        return "vulkan", exe
    return None


def upscale_key(ctx: RunContext, index: int) -> str:
    profile = ctx.brand.image.upscale
    kind = (tool(ctx) or ("none",))[0]
    return content_hash("upscale", UPSCALE_RECIPE, kind, file_hash(source_image(ctx, index)), profile.model, profile.scale)


def frame_image(ctx: RunContext, index: int) -> Path:
    """The still the clips stage should animate: the sharpened one when it exists and is
    current, else the plain picture (the tool may be missing, or may have failed on it)."""
    if enabled(ctx):
        out = ctx.project.upscaled(index)
        if out.exists() and ctx.cache.is_fresh(out, upscale_key(ctx, index)):
            return out
    return ctx.project.image(index)


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    profile = ctx.brand.image.upscale
    if not enabled(ctx):
        reason = "dry run" if profile.enabled else f"off for brand {ctx.brand.id}"
        ctx.log(f"  upscale: skipped ({reason})")
        return

    chosen = tool(ctx)
    if chosen is None:
        ctx.log(
            f"  upscale: skipped (sharpener not found: looked for {ctx.settings.onnx_upscaler_path} and "
            f"{ctx.settings.upscaler_path}; the pictures are used as they are; see `vf doctor`)"
        )
        return
    kind, path = chosen
    width, height = ctx.video_size
    made = failed = 0
    total = len(ctx.script.scenes)
    for scene in ctx.script.scenes:
        if not ctx.project.image(scene.index).exists():
            raise PipelineError(f"scene {scene.index} has no image; run the images stage first")
        source = source_image(ctx, scene.index)
        out = ctx.project.upscaled(scene.index)
        key = upscale_key(ctx, scene.index)
        if ctx.cache.is_fresh(out, key):
            continue
        try:
            if kind == "onnx":
                up.upscale_onnx(path, source, out, width=width, height=height)
            else:
                up.upscale(path, source, out, width=width, height=height, model=profile.model, scale=profile.scale)
        except up.UpscaleError as exc:
            # Never fail a run over sharpening: the plain picture is used for this scene.
            failed += 1
            out.unlink(missing_ok=True)
            ctx.log(f"  upscale: scene {scene.index} not sharpened ({exc}); the plain picture is used")
            if failed >= 2 and made == 0:
                ctx.log("  upscale: the tool is not working on this machine; the other scenes are left as they are")
                break
            continue
        ctx.cache.mark(out, key)
        made += 1
        ctx.log(f"  upscale: scene {scene.index}/{total}")
    ctx.log(f"  upscale: {made} new, {total - made - failed} cached, {failed} left plain ({profile.model}, {kind})")
