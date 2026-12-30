"""Gate 2: the owner looks at every scene image before anything is rendered.

`review.html` is a contact sheet in the project folder. The owner regenerates weak scenes
with `vf regen-image`, then runs `vf accept-images`. Acceptance is tied to the exact image
files: regenerating any scene withdraws it.
"""

from __future__ import annotations

import html
from datetime import datetime, timezone

from vidforge import state
from vidforge.pipeline import RunContext
from vidforge.pipeline.upscale import frame_image
from vidforge.project import content_hash, file_hash

REVIEW_FILE = "review.html"


class ImagesMissing(Exception):
    pass


def images_key(ctx: RunContext) -> str:
    """Hash of every scene image, in order. Upscaling is derived from these, so it is not included."""
    missing = [s.index for s in ctx.script.scenes if not ctx.project.image(s.index).exists()]
    if missing:
        raise ImagesMissing(f"scenes without an image: {', '.join(map(str, missing[:12]))}")
    return content_hash("images", *(file_hash(ctx.project.image(s.index)) for s in ctx.script.scenes))


def is_accepted(ctx: RunContext) -> bool:
    try:
        return state.images_accepted_key(ctx.settings, ctx.project.id) == images_key(ctx)
    except ImagesMissing:
        return False


def accept(ctx: RunContext) -> str:
    key = images_key(ctx)
    state.register_project(ctx.settings, ctx.project)
    state.accept_images(ctx.settings, ctx.project.id, key)
    write_review(ctx)
    return key


def write_review(ctx: RunContext) -> None:
    (ctx.project.dir / REVIEW_FILE).write_text(render_review(ctx), encoding="utf-8")


def render_review(ctx: RunContext) -> str:
    accepted = is_accepted(ctx)
    pid = html.escape(ctx.project.id)
    cards = []
    for scene in ctx.script.scenes:
        shown = frame_image(ctx, scene.index)
        if not shown.exists():
            shown = ctx.project.image(scene.index)
        img = (
            f'<img src="{html.escape(ctx.project.rel(shown))}" alt="scene {scene.index}" loading="lazy">'
            if shown.exists()
            else '<div class="missing">no image yet</div>'
        )
        regens = state.regen_count(ctx.settings, ctx.project.id, scene.index)
        cards.append(
            f"""<article id="scene-{scene.index}">
  {img}
  <div class="meta"><b>{scene.index}</b> · {html.escape(scene.section)} · {scene.motion.replace('_', ' ')}"""
            + (f" · regenerated {regens}×" if regens else "")
            + f"""</div>
  <p class="narration">{html.escape(scene.narration)}</p>
  <p class="prompt">{html.escape(scene.image_prompt)}</p>
  <code>vf regen-image {pid} {scene.index}</code>
</article>"""
        )
    status = (
        '<p class="status ok">Images accepted. <code>vf run</code> continues to the render.</p>'
        if accepted
        else f'<p class="status todo">Waiting for review. Regenerate weak scenes, then run '
        f"<code>vf accept-images {pid}</code>.</p>"
    )
    generated = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review: {html.escape(ctx.script.topic)}</title>
<style>
  :root {{ --bg: #f7f5f0; --fg: #1d1d1b; --muted: #6b6a66; --card: #fff; --line: #e2dfd7; --ok: #2e7d4f; --todo: #a65b00; }}
  @media (prefers-color-scheme: dark) {{
    :root {{ --bg: #161615; --fg: #ecebe6; --muted: #a3a29c; --card: #222220; --line: #34332f; --ok: #6fcf97; --todo: #f2a65a; }}
  }}
  body {{ margin: 0; padding: 24px 16px 48px; background: var(--bg); color: var(--fg);
         font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }}
  header {{ max-width: 1400px; margin: 0 auto 20px; }}
  h1 {{ font-size: 22px; margin: 0 0 4px; }}
  .sub {{ color: var(--muted); margin: 0; }}
  .status {{ font-weight: 600; margin: 12px 0 0; }}
  .status.ok {{ color: var(--ok); }} .status.todo {{ color: var(--todo); }}
  main {{ max-width: 1400px; margin: 0 auto; display: grid; gap: 16px;
         grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }}
  article {{ background: var(--card); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }}
  img, .missing {{ display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: var(--line); }}
  .missing {{ display: grid; place-items: center; color: var(--muted); }}
  .meta, p, code {{ margin: 8px 12px; }}
  .meta {{ color: var(--muted); font-size: 13px; }}
  .narration {{ font-size: 14px; }}
  .prompt {{ color: var(--muted); font-size: 13px; font-style: italic; }}
  code {{ display: block; font-size: 12px; color: var(--muted); margin-bottom: 12px; overflow-wrap: anywhere; }}
  .status code {{ display: inline; margin: 0; font-size: 13px; color: inherit; }}
</style>
</head>
<body>
<header>
  <h1>{html.escape(ctx.script.topic)}</h1>
  <p class="sub">{pid} · {len(ctx.script.scenes)} scenes · {html.escape(ctx.brand.id)} · made {generated}</p>
  {status}
</header>
<main>
{chr(10).join(cards)}
</main>
</body>
</html>
"""
