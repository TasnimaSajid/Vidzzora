"""The pipeline: one module per stage plus runner.py.

Every stage is a function of a RunContext (project id + settings underneath) and must be
idempotent, cached by content hash, and safe to re-run after a crash.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from vidforge.brands import Brand
from vidforge.config import Settings
from vidforge.project import Cache, Project
from vidforge.script import Script


class PipelineError(Exception):
    """A stage could not finish."""


class NotApproved(PipelineError):
    """Stages after Gate 1 refuse to run on an unapproved script."""


class PipelinePaused(PipelineError):
    """The run stopped on purpose and can be resumed later (e.g. the daily quota is used up)."""


@dataclass
class RunContext:
    settings: Settings
    project: Project
    script: Script
    brand: Brand
    fake: bool = False
    # Set after the owner confirmed going past a budget cap for this run.
    allow_over_budget: bool = False
    log: Callable[[str], None] = print
    cache: Cache = field(init=False)

    def __post_init__(self) -> None:
        self.cache = Cache(self.project)

    @property
    def video_size(self) -> tuple[int, int]:
        return self.script.video_size

    @property
    def voice_speed(self) -> float:
        """The brand's speed unless this project was re-timed with `vf respeed`."""
        override = self.project.meta.get("voice_speed")
        return float(override) if override is not None else self.brand.voice.speed

    def scene_state(self, index: int, **fields) -> None:
        """Record per-scene state in the database (paths relative to the project folder)."""
        from vidforge import state

        state.update_scene(self.settings, self.project.id, index, **fields)

    def require_approved(self) -> None:
        if not self.script.approval.approved:
            raise NotApproved(
                f"script for {self.project.id} is not approved. Read it, fact-check it, "
                f"then run: vf approve {self.project.id}"
            )
