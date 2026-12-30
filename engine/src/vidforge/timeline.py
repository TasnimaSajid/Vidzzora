"""Scene timing. Each scene lasts its audio plus a short pause, rounded to whole frames.
Rounding error is carried forward, so the video never drifts from the narration by more
than one frame."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path

from vidforge.config import FPS, SCENE_PAUSE_S

TIMELINE_FILE = "timeline.json"


@dataclass(frozen=True)
class SceneTiming:
    index: int
    audio_s: float  # narration only, without the pause
    start_frame: int
    frames: int

    @property
    def start_s(self) -> float:
        return self.start_frame / FPS

    @property
    def duration_s(self) -> float:
        return self.frames / FPS


def build_timeline(audio_seconds: list[float], pause_s: float = SCENE_PAUSE_S, fps: int = FPS) -> list[SceneTiming]:
    timings, elapsed, prev_end = [], 0.0, 0
    for i, audio in enumerate(audio_seconds, start=1):
        elapsed += audio + pause_s
        end = max(prev_end + 1, round(elapsed * fps))
        timings.append(SceneTiming(index=i, audio_s=audio, start_frame=prev_end, frames=end - prev_end))
        prev_end = end
    return timings


def save_timeline(project_dir: Path, timings: list[SceneTiming]) -> None:
    (project_dir / TIMELINE_FILE).write_text(json.dumps([asdict(t) for t in timings], indent=2), encoding="utf-8")


def load_timeline(project_dir: Path) -> list[SceneTiming]:
    path = project_dir / TIMELINE_FILE
    if not path.exists():
        raise FileNotFoundError(f"{path} is missing; run the voice stage first")
    return [SceneTiming(**row) for row in json.loads(path.read_text(encoding="utf-8"))]
