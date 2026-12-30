"""Thin wrapper over the FFmpeg binary. Always called through subprocess with the
project folder as the working directory and relative paths, which avoids Windows
drive-letter escaping problems in the subtitle filter."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from vidforge.config import ENCODER_CANDIDATES, FPS, VIDEO_SIZE

# Quality knobs per encoder, for the per-scene clips and for the final pass. Clips are
# encoded a notch better than the final, because the final pass re-encodes them.
ENCODER_QUALITY_ARGS: dict[str, dict[str, list[str]]] = {
    "h264_qsv": {
        "clip": ["-preset", "medium", "-global_quality", "14"],
        "final": ["-preset", "medium", "-global_quality", "16"],
    },
    "libx264": {
        "clip": ["-preset", "medium", "-crf", "14"],
        "final": ["-preset", "medium", "-crf", "16"],
    },
    "h264_amf": {
        "clip": ["-quality", "quality", "-rc", "cqp", "-qp_i", "14", "-qp_p", "16"],
        "final": ["-quality", "quality", "-rc", "cqp", "-qp_i", "16", "-qp_p", "18"],
    },
}


class FFmpegError(RuntimeError):
    pass


@dataclass(frozen=True)
class FFmpegInfo:
    path: str
    version: str
    major: int
    has_libass: bool


def run(ffmpeg: str, args: list[str], cwd: Path | None = None, timeout: float | None = None) -> str:
    cmd = [ffmpeg, "-hide_banner", "-nostdin", "-y", *args]
    proc = subprocess.run(
        cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout
    )
    if proc.returncode != 0:
        tail = "\n".join(proc.stderr.strip().splitlines()[-15:])
        raise FFmpegError(f"ffmpeg failed ({proc.returncode}): {tail}")
    return proc.stderr


def probe_ffmpeg(ffmpeg: str) -> FFmpegInfo | None:
    path = shutil.which(ffmpeg)
    if path is None:
        return None
    out = subprocess.run([path, "-hide_banner", "-version"], capture_output=True, text=True).stdout
    first = out.splitlines()[0] if out else ""
    m = re.search(r"ffmpeg version n?(\d+)", first)
    major = int(m.group(1)) if m else 0
    filters = subprocess.run([path, "-hide_banner", "-filters"], capture_output=True, text=True).stdout
    has_libass = bool(re.search(r"^\s*\S+\s+ass\s", filters, re.M)) and "--enable-libass" in out
    return FFmpegInfo(path=path, version=first, major=major, has_libass=has_libass)


def encoder_works(ffmpeg: str, encoder: str, workdir: Path) -> bool:
    """Test-encode one second of 1080p30 and report whether the encoder succeeded."""
    workdir.mkdir(parents=True, exist_ok=True)
    try:
        run(
            ffmpeg,
            [
                "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30:duration=1",
                *video_encode_args(encoder, "final"), "encoder_probe.mp4",
            ],
            cwd=workdir,
            timeout=60,
        )
    except (FFmpegError, subprocess.TimeoutExpired):
        return False
    finally:
        (workdir / "encoder_probe.mp4").unlink(missing_ok=True)
    return True


def detect_encoder(ffmpeg: str, workdir: Path, candidates=ENCODER_CANDIDATES) -> str | None:
    for enc in candidates:
        if encoder_works(ffmpeg, enc, workdir):
            return enc
    return None


def video_encode_args(encoder: str, purpose: str = "clip") -> list[str]:
    """Encode settings for `purpose` ("clip" or "final"). Every clip gets identical
    settings, so the concat demuxer can join clips without re-encoding."""
    quality = ENCODER_QUALITY_ARGS.get(encoder, {}).get(purpose, [])
    return ["-c:v", encoder, *quality, "-pix_fmt", "yuv420p", "-r", str(FPS)]


# Zoom range for scene motion. Strong enough to read as a camera move, gentle enough
# not to shake a still. Pans travel at a fixed zoom, so there is room to move.
ZOOM_MAX = 1.16
PAN_ZOOM = 1.12
# The still is upscaled this many times the output width before zoompan, which rounds the
# crop window to whole source pixels; without it slow moves visibly jitter.
ZOOMPAN_UPSCALE = 4
# After the move: a light sharpen (the free image services serve soft 1024-wide JPEGs that
# are blown up to 1080p) and a gentle lift in colour, so flat or washed-out pictures read as
# bright and clear. No vignette: it darkened the corners, and the owner wants bright frames.
FINISH_FILTERS = "unsharp=5:5:0.7:5:5:0.0,eq=saturation=1.12:contrast=1.03"


def zoompan_filter(motion: str, frames: int, size: tuple[int, int] = VIDEO_SIZE) -> str:
    """Filter chain that turns one still into `frames` frames of slow pan or zoom."""
    w, h = size
    last = max(frames - 1, 1)
    travel = ZOOM_MAX - 1
    centre_x, centre_y = "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    if motion == "zoom_in":
        z, x, y = f"1+{travel:.4f}*on/{last}", centre_x, centre_y
    elif motion == "zoom_out":
        z, x, y = f"{ZOOM_MAX:.4f}-{travel:.4f}*on/{last}", centre_x, centre_y
    elif motion == "pan_left":
        z, x, y = f"{PAN_ZOOM:.4f}", f"(iw-iw/zoom)*(1-on/{last})", centre_y
    elif motion == "pan_right":
        z, x, y = f"{PAN_ZOOM:.4f}", f"(iw-iw/zoom)*on/{last}", centre_y
    else:
        raise ValueError(f"unknown motion {motion!r}")
    up_w, up_h = w * ZOOMPAN_UPSCALE, h * ZOOMPAN_UPSCALE
    return (
        f"scale={up_w}:{up_h}:flags=lanczos,"
        f"zoompan=z='{z}':x='{x}':y='{y}':d={frames}:s={w}x{h}:fps={FPS},"
        f"{FINISH_FILTERS}"
    )


@dataclass(frozen=True)
class MediaInfo:
    duration_s: float
    width: int | None
    height: int | None
    fps: float | None
    video_frames: int | None
    audio_duration_s: float | None


def ffprobe_path(ffmpeg: str) -> str:
    """ffprobe beside the given ffmpeg, else whatever is on PATH."""
    resolved = shutil.which(ffmpeg) or ffmpeg
    sibling = Path(resolved).with_name("ffprobe" + Path(resolved).suffix)
    if sibling.exists():
        return str(sibling)
    return shutil.which("ffprobe") or "ffprobe"


def probe_media(ffmpeg: str, path: Path) -> MediaInfo:
    proc = subprocess.run(
        [
            ffprobe_path(ffmpeg), "-v", "error", "-count_frames", "-show_entries",
            "format=duration:stream=codec_type,width,height,r_frame_rate,nb_read_frames,duration",
            "-of", "json", path.name,
        ],
        cwd=path.parent, capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if proc.returncode != 0:
        raise FFmpegError(f"ffprobe failed on {path.name}: {proc.stderr.strip()[-400:]}")
    data = json.loads(proc.stdout)
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fps = None
    if video and video.get("r_frame_rate"):
        num, _, den = video["r_frame_rate"].partition("/")
        fps = float(num) / float(den or 1)
    return MediaInfo(
        duration_s=float(data["format"]["duration"]),
        width=video.get("width") if video else None,
        height=video.get("height") if video else None,
        fps=fps,
        video_frames=int(video["nb_read_frames"]) if video and video.get("nb_read_frames") else None,
        audio_duration_s=float(audio["duration"]) if audio and audio.get("duration") else None,
    )
