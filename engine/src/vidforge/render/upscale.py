"""Optional image sharpening with Real-ESRGAN, two ways:

* `upscale_onnx`: the realesr-animevideov3 model as ONNX, run on the CPU through onnxruntime
  (which kokoro-onnx already brings in). Works inside Docker and without a graphics driver;
  a few seconds per picture. The model lives in models/realesr-animevideov3-x4.onnx.
* `upscale`: realesrgan-ncnn-vulkan, the GPU build (Vulkan, no CUDA), when it is installed.

Get the Windows build from https://github.com/xinntao/Real-ESRGAN/releases (v0.2.5.0) and
unzip it into data/tools/realesrgan/, or point VF_REALESRGAN at the .exe.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from vidforge.providers.image.util import fit_to

DEFAULT_MODEL = "realesr-animevideov3"
DEFAULT_SCALE = 2
ONNX_WORK_WIDTH = 1024  # pictures wider than this are shrunk first: the model is x4 and the video is 1080p
ONNX_SCALE = 4
TILE, OVERLAP = 256, 8  # tiles keep memory small; the overlap hides the seams
_sessions: dict[str, object] = {}


class UpscaleError(RuntimeError):
    pass


def upscaler_env() -> dict[str, str]:
    """The AMD switchable-graphics Vulkan layer shipped with this laptop's driver makes
    device enumeration fail ("vkEnumeratePhysicalDevices failed 5"). Disabling that one
    layer for the child process fixes it and changes nothing system-wide."""
    return {**os.environ, "DISABLE_LAYER_AMD_SWITCHABLE_GRAPHICS_1": "1"}


def model_available(exe: Path, model: str, scale: int) -> bool:
    models = exe.parent / "models"
    return any((models / f"{name}.param").exists() for name in (f"{model}-x{scale}", model))


def upscale(
    exe: Path,
    source: Path,
    out_path: Path,
    *,
    width: int,
    height: int,
    model: str = DEFAULT_MODEL,
    scale: int = DEFAULT_SCALE,
    timeout: float = 600,
) -> None:
    """Upscale `source` by `scale`, then fit the result to width x height."""
    if not exe.exists():
        raise UpscaleError(f"upscaler not found at {exe}; see `vf doctor`")
    if not model_available(exe, model, scale):
        raise UpscaleError(f"upscaler model {model} (x{scale}) not found in {exe.parent / 'models'}")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    raw = out_path.with_name(out_path.stem + "_raw.png")
    try:
        proc = subprocess.run(
            [str(exe), "-i", str(source), "-o", str(raw), "-n", model, "-s", str(scale)],
            cwd=exe.parent,  # the tool looks for models/ beside itself
            env=upscaler_env(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
        if proc.returncode != 0 or not raw.exists():
            lines = [ln for ln in proc.stderr.strip().splitlines() if not ln.strip().endswith("%")]
            raise UpscaleError(f"upscaler failed ({proc.returncode}): {' | '.join(lines[-3:])}")
        with Image.open(raw) as img:
            fit_to(img.convert("RGB"), width, height).save(out_path, "PNG")
    except subprocess.TimeoutExpired as exc:
        raise UpscaleError(f"upscaler timed out after {timeout:.0f}s on {source.name}") from exc
    finally:
        raw.unlink(missing_ok=True)


def _session(model: Path):
    key = str(model)
    if key not in _sessions:
        import onnxruntime as ort  # noqa: PLC0415 - optional, loaded only when a sharpener runs

        _sessions[key] = ort.InferenceSession(key, providers=["CPUExecutionProvider"])
    return _sessions[key]


def _run_tiled(sess, arr: np.ndarray) -> np.ndarray:
    """x4 of an HxWx3 uint8 picture, tile by tile."""
    h, w, _ = arr.shape
    out = np.zeros((h * ONNX_SCALE, w * ONNX_SCALE, 3), dtype=np.uint8)
    name = sess.get_inputs()[0].name
    for y0 in range(0, h, TILE):
        for x0 in range(0, w, TILE):
            y1, x1 = min(y0 + TILE, h), min(x0 + TILE, w)
            ya, xa = max(y0 - OVERLAP, 0), max(x0 - OVERLAP, 0)
            yb, xb = min(y1 + OVERLAP, h), min(x1 + OVERLAP, w)
            x = arr[ya:yb, xa:xb].astype(np.float32).transpose(2, 0, 1)[None] / 255.0
            y = sess.run(None, {name: x})[0][0]
            tile = np.clip(y.transpose(1, 2, 0) * 255 + 0.5, 0, 255).astype(np.uint8)
            s = ONNX_SCALE
            out[y0 * s:y1 * s, x0 * s:x1 * s] = tile[(y0 - ya) * s:(y1 - ya) * s, (x0 - xa) * s:(x1 - xa) * s]
    return out


def upscale_onnx(model: Path, source: Path, out_path: Path, *, width: int, height: int) -> None:
    """Sharpen `source` with the ONNX model on the CPU, then fit the result to width x height."""
    if not model.exists():
        raise UpscaleError(f"sharpener model not found at {model}")
    try:
        sess = _session(model)
    except Exception as exc:  # noqa: BLE001 - whatever onnxruntime says, the stage must not crash
        raise UpscaleError(f"the sharpener model could not be loaded: {exc}") from exc
    try:
        with Image.open(source) as img:
            img = img.convert("RGB")
            if img.width > ONNX_WORK_WIDTH:
                img = img.resize((ONNX_WORK_WIDTH, round(img.height * ONNX_WORK_WIDTH / img.width)), Image.LANCZOS)
            arr = np.asarray(img)
        big = _run_tiled(sess, arr)
    except Exception as exc:  # noqa: BLE001
        raise UpscaleError(f"sharpener failed on {source.name}: {exc}") from exc
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fit_to(Image.fromarray(big, "RGB"), width, height).save(out_path, "PNG")
