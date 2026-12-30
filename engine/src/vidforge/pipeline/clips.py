"""Stage 7. One silent MP4 per scene with slow pan or zoom."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from vidforge.pipeline import PipelineError, RunContext
from vidforge.pipeline import slides as slides_stage
from vidforge.pipeline.upscale import frame_image
from vidforge.project import content_hash, file_hash
from vidforge.render import ffmpeg as ff
from vidforge.timeline import SceneTiming, load_timeline

CLIP_RECIPE = 4  # bump when the filter or encode settings change, to invalidate old clips


def resolve_encoder(ctx: RunContext) -> str:
    if ctx.settings.encoder:
        return ctx.settings.encoder
    found = ff.detect_encoder(ctx.settings.ffmpeg, ctx.project.dir / "clips")
    if found is None:
        raise PipelineError("no working H.264 encoder; run `vf doctor`")
    ctx.settings.encoder = found
    return found


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    timings = load_timeline(ctx.project.dir)
    encoder = resolve_encoder(ctx)
    (ctx.project.dir / "clips").mkdir(exist_ok=True)
    if slides_stage.enabled(ctx):
        run_slides(ctx, timings, encoder)
        return

    todo: list[tuple[SceneTiming, str, str]] = []
    for scene, timing in zip(ctx.script.scenes, timings, strict=True):
        image = frame_image(ctx, scene.index)
        if not image.exists():
            raise PipelineError(f"scene {scene.index} has no {image.parent.name} file; run the earlier stages first")
        key = content_hash("clip", CLIP_RECIPE, file_hash(image), timing.frames, scene.motion, encoder, *ctx.video_size)
        if ctx.cache.is_fresh(ctx.project.clip(scene.index), key):
            ctx.scene_state(scene.index, clip_path=ctx.project.rel(ctx.project.clip(scene.index)))
        else:
            todo.append((timing, scene.motion, key))

    def render(timing: SceneTiming, motion: str, key: str) -> None:
        out = ctx.project.clip(timing.index)
        ff.run(
            ctx.settings.ffmpeg,
            [
                "-i", ctx.project.rel(frame_image(ctx, timing.index)),
                "-vf", ff.zoompan_filter(motion, timing.frames, ctx.video_size),
                "-frames:v", str(timing.frames),
                *ff.video_encode_args(encoder, "clip"),
                "-an", ctx.project.rel(out),
            ],
            cwd=ctx.project.dir,
        )
        ctx.cache.mark(out, key)
        ctx.scene_state(timing.index, clip_path=ctx.project.rel(out))
        ctx.log(f"  clips: scene {timing.index}/{len(timings)} ({timing.frames} frames, {motion})")

    with ThreadPoolExecutor(max_workers=ctx.settings.clip_concurrency) as pool:
        for f in [pool.submit(render, *item) for item in todo]:
            f.result()
    ctx.log(f"  clips: {len(todo)} rendered, {len(timings) - len(todo)} cached, encoder {encoder}")


def run_slides(ctx: RunContext, timings: list[SceneTiming], encoder: str) -> None:
    """Slides brands: each clip is an animation drawn frame by frame, timed to its narration."""
    todo = []
    for scene, timing in zip(ctx.script.scenes, timings, strict=True):
        key = slides_stage.clip_key(ctx, scene, timing, encoder)
        if ctx.cache.is_fresh(ctx.project.clip(scene.index), key):
            ctx.scene_state(scene.index, clip_path=ctx.project.rel(ctx.project.clip(scene.index)))
        else:
            todo.append((scene, timing, key))

    def render(scene, timing: SceneTiming, key: str) -> None:
        slides_stage.render_clip(ctx, scene, timing, encoder, ff.video_encode_args(encoder, "clip"))
        out = ctx.project.clip(scene.index)
        ctx.cache.mark(out, key)
        ctx.scene_state(scene.index, clip_path=ctx.project.rel(out))
        kind = slides_stage.spec_for(ctx, scene)["kind"]
        ctx.log(f"  clips: scene {timing.index}/{len(timings)} ({timing.frames} frames, {kind} slide)")

    with ThreadPoolExecutor(max_workers=ctx.settings.clip_concurrency) as pool:
        for f in [pool.submit(render, *item) for item in todo]:
            f.result()
    ctx.log(f"  clips: {len(todo)} animated, {len(timings) - len(todo)} cached, encoder {encoder}")
