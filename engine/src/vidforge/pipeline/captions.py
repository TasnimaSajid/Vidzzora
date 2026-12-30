"""Stage 6. captions.ass from the narration text and scene timings."""

from __future__ import annotations

import shutil

from vidforge.pipeline import PipelineError, RunContext
from vidforge.render.captions import Mark, Title, build_cues, render_ass
from vidforge.timeline import load_timeline

CAPTIONS_FILE = "captions.ass"
FONTS_DIR = "fonts"


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    timings = load_timeline(ctx.project.dir)
    size = ctx.video_size
    cues = build_cues([s.narration for s in ctx.script.scenes], timings, size)
    marks = [
        Mark(t.start_s, t.start_s + t.duration_s, s.timeline.date, s.timeline.label)
        for s, t in zip(ctx.script.scenes, timings, strict=True)
        if s.timeline is not None
    ]
    titles = [
        Title(t.start_s, t.duration_s, s.title)
        for s, t in zip(ctx.script.scenes, timings, strict=True)
        # Slides brands draw headings on the slide itself; a big title on top would cover the code.
        if s.title and s.title.strip() and ctx.brand.image.renderer != "slides"
    ]
    (ctx.project.dir / CAPTIONS_FILE).write_text(
        render_ass(cues, ctx.brand.captions, size, marks, titles, marks_above_heading=ctx.brand.image.renderer == "slides"),
        encoding="utf-8",
    )

    # FFmpeg runs inside the project folder with relative paths, so the font travels with it.
    font_name = ctx.brand.captions.font
    source = next(
        (p for ext in (".ttf", ".otf") if (p := ctx.settings.resource_dir("fonts") / f"{font_name}{ext}").exists()),
        None,
    )
    if source is None:
        raise PipelineError(f"caption font {font_name} not found in {ctx.settings.resource_dir('fonts')}")
    fonts = ctx.project.dir / FONTS_DIR
    fonts.mkdir(exist_ok=True)
    if not (fonts / source.name).exists():
        shutil.copy2(source, fonts / source.name)
    ctx.log(
        f"  captions: {len(cues)} cues"
        + (f", {len(marks)} timeline marks" if marks else "")
        + (f", {len(titles)} titles" if titles else "")
    )
