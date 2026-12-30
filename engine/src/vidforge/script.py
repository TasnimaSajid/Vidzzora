"""script.json: the single contract between the writer and the pipeline.
Validated on every load."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Motion = Literal["zoom_in", "zoom_out", "pan_left", "pan_right"]
Aspect = Literal["landscape", "portrait"]
# ai_image and diagram come from the image model; code is drawn locally from visual_source;
# cover shows the picture at visual_source (an https URL) and falls back to the image model.
Visual = Literal["ai_image", "code", "diagram", "cover"]
VIDEO_SIZES: dict[str, tuple[int, int]] = {"landscape": (1920, 1080), "portrait": (1080, 1920)}
SCRIPT_FILE = "script.json"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TimelineMark(_Strict):
    """A date and a short label shown in the corner for the whole scene."""

    date: str = Field(min_length=1, max_length=40)
    label: str = Field(default="", max_length=80)


class Scene(_Strict):
    index: int = Field(ge=1)
    section: str
    narration: str = Field(min_length=1)
    image_prompt: str = Field(min_length=1)
    motion: Motion
    claims: list[str] = Field(default_factory=list)
    visual: Visual = "ai_image"
    visual_source: str | None = None
    timeline: TimelineMark | None = None
    # Big on-screen words for a key moment (a name, a place, a year), shown as the scene opens.
    title: str | None = Field(default=None, max_length=60)


class Source(_Strict):
    id: str
    claim: str
    url: str
    checked: bool = False
    # For the description's source list (title, author or publisher, year, URL).
    title: str | None = None
    publisher: str | None = None
    year: int | None = None


class YouTube(_Strict):
    title_options: list[str] = Field(default_factory=list)
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    thumbnail_concept: str = ""
    # Short words for the thumbnail overlay; defaults to the first title option.
    thumbnail_text: str | None = None


class CentralQuestion(_Strict):
    """The one question the video asks early and answers late."""

    text: str = Field(min_length=1)
    asked_in_scene: int = Field(ge=1)
    answered_in_scene: int = Field(ge=1)


class Approval(_Strict):
    approved: bool = False
    approved_at: datetime | None = None


class Script(_Strict):
    schema_version: Literal[1]
    brand: str
    topic: str
    language: str = "en"
    target_minutes: float = Field(gt=0)
    structure: str
    # landscape is 1920x1080 long form; portrait is 1080x1920 for Shorts and Reels.
    aspect: Aspect = "landscape"
    # How the opening connects to the viewer: "viewer-life" or "modern-object".
    hook_type: str | None = None
    central_question: CentralQuestion | None = None
    scenes: list[Scene] = Field(min_length=1)
    sources: list[Source] = Field(default_factory=list)
    youtube: YouTube = Field(default_factory=YouTube)
    approval: Approval = Field(default_factory=Approval)

    @model_validator(mode="after")
    def _check_references(self) -> Script:
        expected = list(range(1, len(self.scenes) + 1))
        if [s.index for s in self.scenes] != expected:
            raise ValueError("scene indexes must run 1, 2, 3, ... with no gaps")
        ids = [s.id for s in self.sources]
        if len(ids) != len(set(ids)):
            raise ValueError("source ids must be unique")
        known = set(ids)
        for scene in self.scenes:
            missing = [c for c in scene.claims if c not in known]
            if missing:
                raise ValueError(f"scene {scene.index} cites unknown source(s): {', '.join(missing)}")
        return self

    @property
    def video_size(self) -> tuple[int, int]:
        return VIDEO_SIZES[self.aspect]

    @property
    def word_count(self) -> int:
        return sum(len(s.narration.split()) for s in self.scenes)


def load_script(project_dir: Path) -> Script:
    path = project_dir / SCRIPT_FILE
    if not path.exists():
        raise FileNotFoundError(f"{path} does not exist. Write it with /write-script first.")
    return Script.model_validate_json(path.read_text(encoding="utf-8"))


def save_script(project_dir: Path, script: Script) -> None:
    (project_dir / SCRIPT_FILE).write_text(script.model_dump_json(indent=2), encoding="utf-8")
