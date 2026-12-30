"""Environment checks behind `vf doctor`. Kept out of cli.py so the web page can reuse them."""

from __future__ import annotations

import os
import shutil
import time
from collections.abc import Callable
from dataclasses import dataclass
from enum import Enum

from PIL import Image

from vidforge.brands import list_brands, load_brand
from vidforge.config import ENCODER_CANDIDATES, Settings, read_local_config, write_local_config
from vidforge.ledger import generate_image_logged
from vidforge.providers import CLOUDFLARE_PROVIDERS, get_image, get_tts, missing_image_keys
from vidforge.providers.base import ProviderError
from vidforge.quota import neurons_used_today
from vidforge.render import ffmpeg as ff
from vidforge.render import upscale as up

DOCTOR_SENTENCE = "In 2002, a man won a fortune. Five years later, he wished he had torn up the ticket."
DOCTOR_VOICE = "am_michael"
DOCTOR_IMAGE_PROMPT = (
    "flat mid-century editorial illustration, cream, teal and mustard palette, "
    "an old brass key resting on a wooden desk, no text, no letters, no logos"
)


class Status(str, Enum):
    OK = "ok"
    WARN = "warn"
    FAIL = "fail"
    SKIP = "skip"


@dataclass
class Check:
    name: str
    status: Status
    detail: str


def check_ffmpeg(settings: Settings) -> Check:
    """Find ffmpeg and ffprobe, save their full paths in data/local_config.json, and check
    the version and libass. Later checks are skipped if either program is missing."""
    info = ff.probe_ffmpeg(settings.ffmpeg)
    if info is None:
        return Check("FFmpeg", Status.FAIL,
                     f"ffmpeg not found ({settings.ffmpeg!r}). Install it (winget install Gyan.FFmpeg), "
                     "open a new terminal, or set VF_FFMPEG to its full path")
    probe = shutil.which(settings.ffprobe) if settings.ffprobe != "ffprobe" else None
    probe = probe or ff.ffprobe_path(info.path)
    if not shutil.which(probe):
        return Check("FFmpeg", Status.FAIL,
                     f"ffprobe not found next to {info.path} or on PATH. Install a full FFmpeg build "
                     "or set VF_FFPROBE to its full path")
    if info.major and info.major < 6:
        return Check("FFmpeg", Status.FAIL, f"version 6+ required, found: {info.version}")
    if not info.has_libass:
        return Check("FFmpeg", Status.FAIL, f"built without libass: {info.path}")
    local = read_local_config(settings.local_config_path)
    local.ffmpeg, local.ffprobe = info.path, shutil.which(probe)
    write_local_config(settings.local_config_path, local)
    settings.ffmpeg, settings.ffprobe = local.ffmpeg, local.ffprobe
    return Check("FFmpeg", Status.OK,
                 f"{info.version.split(' Copyright')[0]}, libass yes; ffmpeg {local.ffmpeg}, "
                 f"ffprobe {local.ffprobe} (saved to {settings.local_config_path.name})")


def check_encoder(settings: Settings, redetect: bool = False) -> Check:
    workdir = settings.data_dir / "doctor"
    if settings.encoder and not redetect:
        if ff.encoder_works(settings.ffmpeg, settings.encoder, workdir):
            return Check("Encoder", Status.OK, f"{settings.encoder} (configured)")
        return Check("Encoder", Status.FAIL, f"configured encoder {settings.encoder} failed a test encode")

    found = ff.detect_encoder(settings.ffmpeg, workdir)
    if found is None:
        return Check("Encoder", Status.FAIL, f"none of {', '.join(ENCODER_CANDIDATES)} could encode")
    local = read_local_config(settings.local_config_path)
    local.encoder = found
    write_local_config(settings.local_config_path, local)
    settings.encoder = found
    return Check("Encoder", Status.OK, f"{found} (detected, saved to {settings.local_config_path.name})")


def check_kokoro(settings: Settings) -> Check:
    out = settings.data_dir / "doctor" / "kokoro.wav"
    try:
        tts = get_tts("kokoro_local", settings)
        started = time.perf_counter()
        res = tts.synthesize(DOCTOR_SENTENCE, DOCTOR_VOICE, 1.0, out)
        took = time.perf_counter() - started
    except (ProviderError, ValueError) as exc:
        return Check("Kokoro", Status.FAIL, str(exc))
    rel = out.relative_to(settings.home)
    return Check(
        "Kokoro",
        Status.OK,
        f"{DOCTOR_VOICE} spoke {res.duration_seconds:.1f}s in {took:.1f}s -> {rel}",
    )


def check_image(settings: Settings, paid: bool) -> Check:
    """Check the default image provider. Only calls the API when `paid` is set."""
    name = settings.image_provider
    missing = missing_image_keys(name, settings)
    if missing:
        return Check("Image API", Status.FAIL, f"{name}: {' and '.join(missing)} not set in .env")

    is_cloudflare = name in CLOUDFLARE_PROVIDERS
    if not paid:
        detail = f"{name}: keys present; not called. `vf doctor --paid-image` fetches one real image"
        if is_cloudflare:
            detail += f". {_allowance(settings)}"
        return Check("Image API", Status.SKIP, detail)

    provider = get_image(name, settings)
    out = settings.data_dir / "doctor" / f"{name}.png"
    try:
        # One request only: a health check should not hide a flaky provider behind retries.
        res = generate_image_logged(
            settings, provider, prompt=DOCTOR_IMAGE_PROMPT, width=1920, height=1080, out_path=out,
            note="vf doctor", retries=0,
        )
    except ProviderError as exc:
        return Check("Image API", Status.FAIL, str(exc))

    rel = out.relative_to(settings.home)
    original = (
        f"original {res.original_width}x{res.original_height}, "
        if res.original_width and (res.original_width, res.original_height) != (res.width, res.height)
        else ""
    )
    detail = f"{name}: {original}saved {res.width}x{res.height} -> {rel}; "
    if is_cloudflare:
        detail += f"{res.units:g} Neurons{' (estimate)' if res.estimated else ''}. {_allowance(settings)}"
    else:
        detail += f"${res.cost_usd:.4f}"
    return Check("Image API", Status.OK, detail)


def _allowance(settings: Settings) -> str:
    used = neurons_used_today(settings)
    return (
        f"{used:,.1f} of {settings.cloudflare_free_neurons_per_day:,.0f} free Neurons used today "
        "by the ledger"
    )


def _check_onnx_upscaler(settings: Settings, model, missing_status, need: str) -> Check:
    workdir = settings.data_dir / "doctor"
    workdir.mkdir(parents=True, exist_ok=True)
    source, out = workdir / "upscaler_in.png", workdir / "upscaler_out.png"
    Image.new("RGB", (64, 36), (40, 140, 130)).save(source)
    started = time.perf_counter()
    try:
        up.upscale_onnx(model, source, out, width=128, height=72)
        with Image.open(out) as img:
            size = img.size
    except up.UpscaleError as exc:
        return Check("Upscaler", missing_status, f"{exc}{need}")
    finally:
        source.unlink(missing_ok=True)
        out.unlink(missing_ok=True)
    if size != (128, 72):
        return Check("Upscaler", missing_status, f"unexpected output size {size}{need}")
    return Check("Upscaler", Status.OK, f"sharpener {model.name} ran on the CPU in {time.perf_counter() - started:.1f}s")


def check_upscaler(settings: Settings) -> Check:
    """Upscale one tiny image. Only a failure if some brand has the upscale step enabled."""
    needed_by = []
    for brand_id in list_brands(settings):
        try:
            if load_brand(settings, brand_id).image.upscale.enabled:
                needed_by.append(brand_id)
        except Exception:  # noqa: BLE001 - a broken brand file is not the upscaler's problem
            continue
    exe = settings.upscaler_path
    model = settings.onnx_upscaler_path
    # A warning, not a failure: a run without the sharpener still finishes, with plain pictures.
    missing_status = Status.WARN if needed_by else Status.SKIP
    need = f" (wanted by {', '.join(needed_by)}; runs go on without it)" if needed_by else " (no brand uses it)"
    if model.exists():
        return _check_onnx_upscaler(settings, model, missing_status, need)
    if not exe.exists():
        return Check("Upscaler", missing_status, f"no sharpener: {model} and realesrgan-ncnn-vulkan at {exe} not found{need}")
    if exe.suffix.lower() == ".exe" and os.name != "nt":
        return Check("Upscaler", missing_status, f"{exe} is a Windows program and this engine runs on {os.name}{need}")

    workdir = settings.data_dir / "doctor"
    workdir.mkdir(parents=True, exist_ok=True)
    source, out = workdir / "upscaler_in.png", workdir / "upscaler_out.png"
    Image.new("RGB", (64, 36), (40, 140, 130)).save(source)
    started = time.perf_counter()
    try:
        up.upscale(exe, source, out, width=128, height=72)
        with Image.open(out) as img:
            size = img.size
    except up.UpscaleError as exc:
        return Check("Upscaler", missing_status, f"{exc}{need}")
    finally:
        source.unlink(missing_ok=True)
        out.unlink(missing_ok=True)
    if size != (128, 72):
        return Check("Upscaler", missing_status, f"unexpected output size {size}{need}")
    return Check(
        "Upscaler",
        Status.OK,
        f"realesrgan-ncnn-vulkan ran {up.DEFAULT_MODEL} x{up.DEFAULT_SCALE} in "
        f"{time.perf_counter() - started:.1f}s{need}",
    )


def check_disk(settings: Settings) -> Check:
    settings.home.mkdir(parents=True, exist_ok=True)
    free_gb = shutil.disk_usage(settings.home).free / 1e9
    status = Status.OK if free_gb >= settings.min_free_disk_gb else Status.FAIL
    return Check("Free disk", status, f"{free_gb:.1f} GB free (minimum {settings.min_free_disk_gb:.0f} GB)")


def run_checks(
    settings: Settings,
    *,
    paid_image: bool = False,
    redetect_encoder: bool = False,
    on_check: Callable[[Check], None] | None = None,
) -> list[Check]:
    steps: list[tuple[str, Callable[[], Check]]] = [
        ("FFmpeg", lambda: check_ffmpeg(settings)),
        ("Encoder", lambda: check_encoder(settings, redetect_encoder)),
        ("Kokoro", lambda: check_kokoro(settings)),
        ("Image API", lambda: check_image(settings, paid_image)),
        ("Upscaler", lambda: check_upscaler(settings)),
        ("Free disk", lambda: check_disk(settings)),
    ]
    results = []
    needs_ffmpeg = {"Encoder"}
    for name, step in steps:
        if name in needs_ffmpeg and results and results[0].status is Status.FAIL:
            c = Check(name, Status.SKIP, "skipped: FFmpeg is missing (see above)")
            results.append(c)
            if on_check:
                on_check(c)
            continue
        try:
            c = step()
        except Exception as exc:  # noqa: BLE001 - one broken check must not hide the others
            c = Check(name, Status.FAIL, f"{type(exc).__name__}: {exc}")
        results.append(c)
        if on_check:
            on_check(c)
    return results
