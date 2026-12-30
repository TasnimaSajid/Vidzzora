"""Code-drawn scenes for brands with `image.renderer: slides` (the code explainers).

Every scene is an animated slide (render/slides.py) instead of a picture from the image
model: the images stage draws each slide's finished state as the scene's still (for the
review page), the clips stage renders the animation timed to the narration, and the
package stage draws the thumbnails (render/thumb_art.py). Nothing here calls a provider,
so a slides video costs nothing.
"""

from __future__ import annotations

import json
import threading
from collections import Counter
from pathlib import Path

from vidforge.pipeline import RunContext
from vidforge.project import PROJECT_FILE, content_hash
from vidforge.render import slides as sl
from vidforge.render import thumb_art
from vidforge.render.backdrops import BACKDROPS

# Kinds that make the best thumbnail picture, best first.
THUMB_PREFERENCE = ("sort", "search", "array", "flow", "stack", "queue", "code", "trick", "points", "title")


def enabled(ctx: RunContext) -> bool:
    return ctx.brand.image.renderer == "slides"


_choosing = threading.Lock()


def backdrop_for(ctx: RunContext) -> str:
    """The background colours of this video. The first time, the colouring used least so far is
    taken and written down in the project, so ten videos in a row all look different and a video
    keeps its colours when it is made again."""
    meta = ctx.project.meta
    if meta.get("backdrop") in BACKDROPS:
        return meta["backdrop"]
    with _choosing:
        meta = ctx.project.meta
        if meta.get("backdrop") in BACKDROPS:
            return meta["backdrop"]
        used: Counter[str] = Counter()
        for path in ctx.project.dir.parent.glob(f"*/{PROJECT_FILE}"):
            try:
                used[json.loads(path.read_text(encoding="utf-8")).get("backdrop")] += 1
            except (OSError, ValueError, AttributeError):
                continue
        # Among the least used, the project's own id decides, so the order is not always the same.
        meta["backdrop"] = min(BACKDROPS, key=lambda name: (used[name], content_hash(ctx.project.id, name)))
        target = ctx.project.dir / PROJECT_FILE
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(meta, indent=2), encoding="utf-8")
        tmp.replace(target)
        return meta["backdrop"]


def spec_for(ctx: RunContext, scene) -> dict:
    """The scene's slide spec. A code slide showing the same code as the scene before it
    continues that scene: same heading, and the highlight starts where the last one ended."""
    # The opening may be the bare title; any later scene without a slide gets one from its words.
    spec = sl.parse_spec(scene.visual, scene.visual_source, scene.title, ctx.script.topic,
                         scene.narration if scene.index > 1 else "")
    if spec.get("kind") != "code" or scene.index <= 1:
        return spec
    prev_scene = next((s for s in ctx.script.scenes if s.index == scene.index - 1), None)
    if prev_scene is None:
        return spec
    prev = spec_for(ctx, prev_scene)
    if prev.get("kind") == "code" and sl.clean_code(str(prev.get("code") or "")) == sl.clean_code(str(spec.get("code") or "")):
        spec = dict(spec)
        spec["title"] = prev.get("title")
        spec["file"] = prev.get("file")
        spec["_from"] = sl.code_steps(prev)[1][-1]["lines"]
    return spec


def code_text(source: str | None) -> str:
    """The code to show on a plain code card: a slide spec's "code" when the script holds a
    spec (written for a slides brand) but the brand draws still cards."""
    raw = (source or "").strip()
    if raw.startswith("{"):
        try:
            spec = json.loads(raw)
        except json.JSONDecodeError:
            return raw
        if isinstance(spec, dict) and isinstance(spec.get("code"), str):
            return spec["code"]
    return raw


def fonts_dir(ctx: RunContext) -> Path:
    return ctx.settings.resource_dir("fonts")


def _spec_text(ctx: RunContext, scene) -> str:
    return json.dumps(spec_for(ctx, scene), sort_keys=True, ensure_ascii=False)


def still_key(ctx: RunContext, scene) -> str:
    return content_hash("slide-still", sl.SLIDES_RECIPE, _spec_text(ctx, scene), scene.narration,
                        backdrop_for(ctx), *ctx.video_size)


def clip_key(ctx: RunContext, scene, timing, encoder: str) -> str:
    return content_hash(
        "slide-clip", sl.SLIDES_RECIPE, _spec_text(ctx, scene), scene.narration, round(timing.audio_s, 3),
        timing.frames, encoder, backdrop_for(ctx), *ctx.video_size,
    )


def build(ctx: RunContext, scene, size: tuple[int, int] | None = None, audio_s: float = 6.0,
          duration_s: float | None = None) -> sl.Slide:
    return sl.build_slide(spec_for(ctx, scene), size or ctx.video_size, fonts_dir(ctx), scene.narration, audio_s,
                          duration_s if duration_s is not None else audio_s + 0.35, backdrop_for(ctx))


def draw_still(ctx: RunContext, scene, out: Path) -> None:
    sl.render_still(build(ctx, scene), out)


def render_clip(ctx: RunContext, scene, timing, encoder: str, encode_args: list[str]) -> None:
    out = ctx.project.clip(scene.index)
    out.parent.mkdir(parents=True, exist_ok=True)
    slide = build(ctx, scene, audio_s=timing.audio_s, duration_s=timing.duration_s)
    sl.render_clip(slide, timing.frames, ctx.settings.ffmpeg, encode_args, ctx.project.rel(out), ctx.project.dir)


def draw_thumbnail_bases(ctx: RunContext, folder: Path, count: int, size: tuple[int, int]) -> int:
    """Wordless thumbnail backgrounds, each one different. Returns how many were drawn anew."""
    rank = {k: i for i, k in enumerate(THUMB_PREFERENCE)}
    specs = [spec_for(ctx, s) for s in ctx.script.scenes]
    kinds = sorted({str(s.get("kind")) for s in specs}, key=lambda k: rank.get(k, 99))
    code = next(("\n".join(sl.clean_code(str(s["code"]))) for s in specs if s.get("kind") == "code" and s.get("code")), "")
    made = 0
    for n, name in enumerate(thumb_art.choose(kinds, count), start=1):
        base = folder / f"thumbnail_{n}_base.png"
        key = content_hash("thumb-art", thumb_art.THUMB_ART_RECIPE, name, code if name == "code" else "", *size)
        if ctx.cache.is_fresh(base, key):
            continue
        thumb_art.draw(name, code, size, fonts_dir(ctx), base)
        ctx.cache.mark(base, key)
        made += 1
    return made
