"""Stage 9. Three thumbnail candidates and upload/metadata.txt.

Thumbnail pictures come from the image provider, so this stage can spend quota: it checks
approval and goes through the ledger like the images stage.
"""

from __future__ import annotations

from pathlib import Path

from vidforge.brands import compose_image_prompt
from vidforge.budget import check_budget
from vidforge.ledger import generate_image_logged
from vidforge.pipeline import PipelineError, PipelinePaused, RunContext, images
from vidforge.pipeline import slides as slides_stage
from vidforge.pipeline import upscale as upscale_stage
from vidforge.pipeline.assemble import music_source
from vidforge.project import content_hash, file_hash
from vidforge.providers.base import ProviderError, QuotaExceeded
from vidforge.render import thumbnail as th
from vidforge.render import upscale as up
from vidforge.render.finish import apply_finish, finish_key
from vidforge.render.stickman import figure_key
from vidforge.render.metadata import render_metadata

UPLOAD_DIR = "upload"
THUMBNAILS = 3
THUMBNAIL_FONT = "Montserrat-Black.ttf"
PACKAGE_RECIPE = 1


def source_key(ctx: RunContext, name: str, prompt: str, n: int) -> str:
    """Cache key of what the model returned for thumbnail `n`: the same whatever finish is on."""
    return content_hash("thumb-source", name, prompt, n, ctx.brand.image.seed, *th.SIZE)


def thumbnail_text(ctx: RunContext) -> str:
    yt = ctx.script.youtube
    text = yt.thumbnail_text or (yt.title_options[0] if yt.title_options else ctx.script.topic)
    return th.thumbnail_words(text)


def music_credit(ctx: RunContext) -> str | None:
    """The credit the music's licence asks for in the video description, from the note beside the track."""
    music = music_source(ctx)
    note = _licence_note(music) if music is not None else None
    if note is None:
        return None
    for line in note.read_text(encoding="utf-8").splitlines():
        if line.lower().startswith("credit line for the video description:"):
            return line.split(":", 1)[1].strip()
    return None


def _licence_note(music: Path) -> Path | None:
    return next((p for p in music.parent.glob(f"{music.stem}*") if p.suffix.lower() in (".txt", ".md")), None)


def _overlay(ctx: RunContext, n: int, source: Path, text: str) -> Path:
    """Puts the words on thumbnail `n`. Nothing is drawn when picture and words are unchanged."""
    out = ctx.project.dir / UPLOAD_DIR / f"thumbnail_{n}.png"
    key = content_hash("thumb", PACKAGE_RECIPE, file_hash(source), text, ctx.brand.captions.colour)
    if not ctx.cache.is_fresh(out, key):
        font = ctx.settings.resource_dir("fonts") / THUMBNAIL_FONT
        th.render_thumbnail(source, text, font, out, colour=ctx.brand.captions.colour)
        ctx.cache.mark(out, key)
    return out


def own_picture(ctx: RunContext, n: int) -> Path:
    """Where the owner's own picture for thumbnail `n` is kept. While it is there it is the
    thumbnail's picture, in every format, and a new render does not replace it."""
    return ctx.project.dir / UPLOAD_DIR / "pictures" / f"thumbnail_{n}_own.png"


def own_pictures(ctx: RunContext) -> list[int]:
    return [n for n in range(1, THUMBNAILS + 1) if own_picture(ctx, n).exists()]


def _made_picture(ctx: RunContext, n: int) -> Path:
    pictures = ctx.project.dir / UPLOAD_DIR / "pictures"
    base, sharp = pictures / f"thumbnail_{n}_base.png", pictures / f"thumbnail_{n}_upscaled.png"
    # A sharpened copy older than its picture belongs to an earlier picture.
    fresh = sharp.exists() and (not base.exists() or sharp.stat().st_mtime >= base.stat().st_mtime)
    return sharp if fresh else base


def set_own_picture(ctx: RunContext, n: int, data: bytes, text: str) -> None:
    """The owner's own picture becomes thumbnail `n`: cut to 16:9 around its middle, with the
    words on top like the others. Costs nothing. Raises ValueError for a file that is no picture."""
    import io

    from PIL import Image, ImageOps, UnidentifiedImageError

    if not 1 <= n <= THUMBNAILS:
        raise ValueError(f"thumbnails are numbered 1 to {THUMBNAILS}")
    try:
        with Image.open(io.BytesIO(data)) as img:
            if img.width * img.height > 60_000_000:
                raise ValueError("this picture is too large; use one under 60 megapixels")
            img = ImageOps.exif_transpose(img).convert("RGB")  # a phone photo comes turned on its side
            fitted = ImageOps.fit(img, th.SIZE, Image.Resampling.LANCZOS)
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("this file is not a picture the engine can read; use a JPEG, PNG or WebP") from exc
    out = own_picture(ctx, n)
    out.parent.mkdir(parents=True, exist_ok=True)
    fitted.save(out, "PNG")
    _overlay(ctx, n, out, th.thumbnail_words(text))


def remove_own_picture(ctx: RunContext, n: int, text: str) -> bool:
    """Back to the picture that was made for thumbnail `n`. True when there was an own one."""
    own = own_picture(ctx, n)
    had = own.exists()
    own.unlink(missing_ok=True)
    if had:
        if slides_stage.enabled(ctx):
            slides_stage.draw_thumbnail_bases(ctx, own.parent, THUMBNAILS, th.SIZE)
        made = _made_picture(ctx, n)
        if made.exists():
            _overlay(ctx, n, made, th.thumbnail_words(text))
    return had


def change_text(ctx: RunContext, text: str) -> int:
    """New words on the finished thumbnails. The pictures are kept, so no quota is spent."""
    pictures = ctx.project.dir / UPLOAD_DIR / "pictures"
    if slides_stage.enabled(ctx):
        # Videos made before the wordless backgrounds get them here. Drawing them is free.
        slides_stage.draw_thumbnail_bases(ctx, pictures, THUMBNAILS, th.SIZE)
    done = 0
    for n in range(1, THUMBNAILS + 1):
        own = own_picture(ctx, n)
        source = own if own.exists() else _made_picture(ctx, n)
        if source.exists():
            _overlay(ctx, n, source, th.thumbnail_words(text))
            done += 1
    return done


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    yt = ctx.script.youtube
    if not yt.thumbnail_concept.strip():
        raise PipelineError("script.json has no youtube.thumbnail_concept to make thumbnails from")
    upload = ctx.project.dir / UPLOAD_DIR
    font = ctx.settings.resource_dir("fonts") / THUMBNAIL_FONT
    if not font.exists():
        raise PipelineError(f"thumbnail font {font} is missing")

    text = thumbnail_text(ctx)
    if slides_stage.enabled(ctx):
        # Code-drawn videos: the thumbnails are drawn too, nothing is requested.
        made = slides_stage.draw_thumbnail_bases(ctx, upload / "pictures", THUMBNAILS, th.SIZE)
        prompt, figures, todo = "", "", [None] * made
    else:
        name = images.provider_name(ctx)
        provider = images.get_image(name, ctx.settings)
        prompt = compose_image_prompt(
            ctx.brand, yt.thumbnail_concept, provider.prompt_hint, getattr(provider, "prompt_token_budget", None)
        )
        figures = images.figures_for(ctx, yt.thumbnail_concept)

        todo = []
        for n in range(1, THUMBNAILS + 1):
            base = upload / "pictures" / f"thumbnail_{n}_base.png"
            key = content_hash("thumb-base", name, prompt, n, *finish_key(ctx.brand.image.finish), *figure_key(figures))
            if ctx.cache.is_fresh(base, key):
                continue
            original = images.find_original(base)
            if original is not None and ctx.cache.is_fresh(original, source_key(ctx, name, prompt, n)):
                # Only the finish changed: the kept picture is finished again, nothing is requested.
                images.refinish(ctx, original, base, size=th.SIZE, prompt=prompt, figures=figures)
                ctx.cache.mark(base, key)
                continue
            todo.append((n, base, key))
        if todo and not ctx.allow_over_budget:
            check_budget(ctx.settings, ctx.project.id, len(todo) * provider.price_per_image_usd)

        for n, base, key in todo:
            try:
                # No seed on the default model, so each request gives a different picture;
                # the fake provider uses the number to vary its output.
                generate_image_logged(
                    ctx.settings, provider, prompt=prompt, width=th.SIZE[0], height=th.SIZE[1], out_path=base,
                    seed=(ctx.brand.image.seed or 0) + n, user=ctx.project.user,
                    project_id=ctx.project.id,
                    note=f"thumbnail {n}", content_key=key,
                )
            except QuotaExceeded as exc:
                raise PipelinePaused(f"{exc} Run `vf run {ctx.project.id}` again after the reset.") from exc
            except ProviderError as exc:
                raise PipelineError(f"thumbnail {n}: {exc}") from exc
            apply_finish(base, ctx.brand.image.finish, prompt, figures)
            ctx.cache.mark(base, key)
            original = images.find_original(base)
            if original is not None:
                ctx.cache.mark(original, source_key(ctx, name, prompt, n))

    # The same sharpener as the scenes (the CPU model first; a Windows .exe only on Windows),
    # run on the model's own picture and finished afterwards. A thumbnail is never worth a
    # failed video: when the sharpener fails, the plain picture is used and the run goes on.
    sharpener = upscale_stage.tool(ctx) if upscale_stage.enabled(ctx) else None
    names = []
    for n in range(1, THUMBNAILS + 1):
        base = upload / "pictures" / f"thumbnail_{n}_base.png"
        source = base
        original = images.find_original(base)
        if sharpener is not None and original is not None:
            kind, path = sharpener
            sharp = upload / "pictures" / f"thumbnail_{n}_upscaled.png"
            skey = content_hash("thumb-up", kind, file_hash(original), ctx.brand.image.upscale.model,
                                *finish_key(ctx.brand.image.finish), *figure_key(figures))
            if ctx.cache.is_fresh(sharp, skey):
                source = sharp
            else:
                try:
                    if kind == "onnx":
                        up.upscale_onnx(path, original, sharp, width=th.SIZE[0], height=th.SIZE[1])
                    else:
                        up.upscale(path, original, sharp, width=th.SIZE[0], height=th.SIZE[1],
                                   model=ctx.brand.image.upscale.model, scale=ctx.brand.image.upscale.scale)
                except up.UpscaleError as exc:
                    ctx.log(f"  package: thumbnail {n} not sharpened ({exc}); the plain picture is used")
                else:
                    apply_finish(sharp, ctx.brand.image.finish, prompt, figures)
                    ctx.cache.mark(sharp, skey)
                    source = sharp
        own = own_picture(ctx, n)
        names.append(_overlay(ctx, n, own if own.exists() else source, text).name)

    music = music_source(ctx)
    note = None
    if music is not None:
        licence = _licence_note(music)
        note = f"{music.name}; licence note: {licence.name if licence else 'MISSING, add one beside the track'}"
    credit = music_credit(ctx)
    (upload / "metadata.txt").write_text(render_metadata(ctx.script, names, note, credit), encoding="utf-8")
    ctx.log(f"  package: {len(names)} thumbnails ({len(todo)} new pictures), metadata.txt")
