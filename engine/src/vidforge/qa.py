"""Automatic checks on a finished render. Writes qa_report.json."""

from __future__ import annotations

import json
import re
import subprocess
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

import soundfile as sf

from vidforge.config import FPS, Settings
from vidforge.project import Project
from vidforge.render import ffmpeg as ff
from vidforge.render.captions import scene_cues
from vidforge.script import Script
from vidforge.timeline import SceneTiming

QA_FILE = "qa_report.json"
PASS, WARN, FAIL = "pass", "warn", "fail"

MAX_LENGTH_DRIFT_S = 0.5
LOUDNESS_RANGE_LUFS = (-15.0, -13.0)
MAX_PROJECT_BYTES = 1.5e9
# The final pass normalises loudness (M4), so a miss is a failure.
LOUDNESS_ENFORCED = True
THUMBNAIL_SIZE = (1280, 720)
THUMBNAIL_COUNT = 3


@dataclass
class QACheck:
    name: str
    status: str
    detail: str


@dataclass
class QAReport:
    project_id: str
    created_at: str
    passed: bool
    checks: list[QACheck]

    def write(self, project_dir: Path) -> None:
        (project_dir / QA_FILE).write_text(json.dumps(asdict(self), indent=2), encoding="utf-8")


def measure_loudness(ffmpeg: str, path: Path) -> float | None:
    """Integrated loudness in LUFS (EBU R128), or None if it cannot be measured."""
    proc = subprocess.run(
        [ffmpeg, "-hide_banner", "-nostdin", "-i", path.name, "-map", "0:a:0", "-af", "ebur128", "-f", "null", "-"],
        cwd=path.parent, capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    summary = proc.stderr.rsplit("Summary:", 1)[-1] if "Summary:" in proc.stderr else ""
    m = re.search(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", summary)
    return float(m.group(1)) if m else None


def folder_bytes(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


def run_qa(
    settings: Settings,
    project: Project,
    script: Script,
    timings: list[SceneTiming],
) -> QAReport:
    checks: list[QACheck] = []
    pdir = project.dir
    final = pdir / "final.mp4"
    narration = pdir / "narration.wav"

    # No scene is missing audio, an image or a clip.
    missing = []
    for scene in script.scenes:
        for label, path in (
            ("audio", project.audio(scene.index)),
            ("image", project.image(scene.index)),
            ("clip", project.clip(scene.index)),
        ):
            if not path.exists() or path.stat().st_size == 0:
                missing.append(f"scene {scene.index} {label}")
    checks.append(
        QACheck("scene files", FAIL if missing else PASS,
                ", ".join(missing[:10]) + (" ..." if len(missing) > 10 else "") if missing
                else f"all {len(script.scenes)} scenes have audio, an image and a clip")
    )

    if not final.exists() or not narration.exists():
        checks.append(QACheck("final video", FAIL, "final.mp4 or narration.wav is missing"))
        return _report(project, checks)

    info = ff.probe_media(settings.ffmpeg, final)
    narration_s = sf.info(narration).duration

    drift = abs(info.duration_s - narration_s)
    checks.append(
        QACheck("length", PASS if drift <= MAX_LENGTH_DRIFT_S else FAIL,
                f"video {info.duration_s:.2f}s, narration {narration_s:.2f}s, difference {drift:.2f}s "
                f"(limit {MAX_LENGTH_DRIFT_S}s)")
    )

    right_format = (info.width, info.height) == script.video_size and info.fps is not None and abs(info.fps - FPS) < 0.01
    checks.append(
        QACheck("format", PASS if right_format else FAIL,
                f"{info.width}x{info.height} at {info.fps:g} fps (expected {script.video_size[0]}x{script.video_size[1]} at {FPS})")
    )

    expected_frames = sum(t.frames for t in timings)
    plays = info.video_frames == expected_frames and info.audio_duration_s is not None
    checks.append(
        QACheck("plays through", PASS if plays else FAIL,
                f"decoded {info.video_frames} of {expected_frames} frames, "
                f"audio {'present' if info.audio_duration_s is not None else 'MISSING'}")
    )

    lufs = measure_loudness(settings.ffmpeg, final)
    lo, hi = LOUDNESS_RANGE_LUFS
    if lufs is None:
        checks.append(QACheck("loudness", FAIL if LOUDNESS_ENFORCED else WARN, "could not measure loudness"))
    elif lo <= lufs <= hi:
        checks.append(QACheck("loudness", PASS, f"{lufs:.1f} LUFS (target {lo:g} to {hi:g})"))
    else:
        note = "" if LOUDNESS_ENFORCED else "; normalisation arrives in M4, so this is a warning for now"
        checks.append(QACheck("loudness", FAIL if LOUDNESS_ENFORCED else WARN,
                              f"{lufs:.1f} LUFS, outside {lo:g} to {hi:g}{note}"))

    # No caption runs past the end of its scene.
    late, total_cues = [], 0
    for scene, timing in zip(script.scenes, timings, strict=True):
        scene_end = timing.start_s + timing.duration_s
        cues = scene_cues(scene.narration, timing, script.video_size)
        total_cues += len(cues)
        if any(cue.end_s > scene_end + 1e-6 for cue in cues):
            late.append(f"scene {scene.index}")
    ass = pdir / "captions.ass"
    written = ass.read_text(encoding="utf-8").count("\nDialogue: 0,") if ass.exists() else 0
    if late:
        checks.append(QACheck("captions", FAIL, "captions run past the end of " + ", ".join(late[:10])))
    elif written != total_cues:
        checks.append(QACheck("captions", FAIL, f"captions.ass has {written} cues, expected {total_cues}"))
    else:
        checks.append(QACheck("captions", PASS, f"{total_cues} cues, none past the end of its scene"))

    checks.extend(package_checks(pdir))

    size = folder_bytes(pdir)
    checks.append(
        QACheck("disk", PASS if size <= MAX_PROJECT_BYTES else WARN,
                f"project folder is {size / 1e6:,.0f} MB (target under {MAX_PROJECT_BYTES / 1e6:,.0f} MB; "
                "`vf clean` removes intermediates)")
    )
    return _report(project, checks)


def package_checks(pdir: Path) -> list[QACheck]:
    """Three 1280x720 thumbnails and a complete metadata.txt in upload/."""
    from PIL import Image

    checks = []
    upload = pdir / "upload"
    sizes = []
    for n in range(1, THUMBNAIL_COUNT + 1):
        path = upload / f"thumbnail_{n}.png"
        if path.exists():
            with Image.open(path) as img:
                sizes.append((path.name, img.size, img.format))
    good = [s for s in sizes if s[1] == THUMBNAIL_SIZE and s[2] == "PNG"]
    checks.append(
        QACheck("thumbnails", PASS if len(good) == THUMBNAIL_COUNT else FAIL,
                f"{len(good)} of {THUMBNAIL_COUNT} thumbnails are {THUMBNAIL_SIZE[0]}x{THUMBNAIL_SIZE[1]} PNG")
    )

    meta = upload / "metadata.txt"
    if not meta.exists():
        checks.append(QACheck("metadata", FAIL, "upload/metadata.txt is missing"))
        return checks
    text = meta.read_text(encoding="utf-8")
    needed = {
        "title options": "TITLE OPTIONS\n1. ",
        "description": "DESCRIPTION\n",
        "tags": "TAGS\n",
        "thumbnails": "THUMBNAILS\n- thumbnail_1.png",
        "disclosure checklist": "BEFORE YOU PUBLISH\n[ ] Check YouTube's current rules on altered",
    }
    missing = [name for name, marker in needed.items() if marker not in text]
    if "DESCRIPTION\n\n" in text:
        missing.append("description text")
    if "TAGS\n\n" in text or text.rstrip().endswith("TAGS"):
        missing.append("tags")
    too_long = "too long:" in text
    if missing:
        checks.append(QACheck("metadata", FAIL, "metadata.txt is missing: " + ", ".join(dict.fromkeys(missing))))
    elif too_long:
        checks.append(QACheck("metadata", WARN, "a title option is over YouTube's 100-character limit"))
    else:
        checks.append(QACheck("metadata", PASS, "titles, description, sources, tags, thumbnails and checklist present"))
    if "licence note: MISSING" in text:
        checks.append(QACheck("music licence", WARN, "the music track has no licence note beside it"))
    return checks


def _report(project: Project, checks: list[QACheck]) -> QAReport:
    return QAReport(
        project_id=project.id,
        created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        passed=not any(c.status == FAIL for c in checks),
        checks=checks,
    )
