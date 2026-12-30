"""Database tables. The database is the source of truth for state; the project folder is
the source of truth for files. Every row carries owner_id so multi-user is a migration,
not a rewrite."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlmodel import Field, SQLModel

# cost_event.outcome values
OK = "ok"  # the call returned a usable result
RETRY = "retry"  # the attempt failed and another attempt followed
FAILED = "failed"  # the attempt failed and nothing followed
QUOTA_STOP = "quota_stop"  # the provider said the free allowance is used up

# project.status values
P_DRAFT = "draft"
P_APPROVED = "approved"
P_RENDERING = "rendering"
P_REVIEW = "waiting_for_review"  # Gate 2: the owner must look at the images
P_PAUSED = "paused"
P_FAILED = "failed"
P_QA_FAILED = "qa_failed"
P_RENDERED = "rendered"

# stage_run.status values
S_RUNNING = "running"
S_DONE = "done"
S_FAILED = "failed"
S_PAUSED = "paused"
S_INTERRUPTED = "interrupted"  # the process died while the stage was running


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ProjectRow(SQLModel, table=True):
    """One row per video."""

    __tablename__ = "project"

    id: str = Field(primary_key=True)
    owner_id: str = Field(default="local", index=True)
    brand: str
    topic: str
    status: str = Field(default=P_DRAFT, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    # Gate 2: hash of the scene images the owner accepted. A regenerated image changes it.
    images_accepted_key: str | None = None
    images_accepted_at: datetime | None = None


class SceneRow(SQLModel, table=True):
    """Per-scene state and cache keys."""

    __tablename__ = "scene"

    id: int | None = Field(default=None, primary_key=True)
    owner_id: str = Field(default="local", index=True)
    project_id: str = Field(index=True)
    index: int
    narration_hash: str | None = None
    prompt_hash: str | None = None
    duration_s: float | None = None
    audio_path: str | None = None
    image_path: str | None = None
    clip_path: str | None = None
    regen_count: int = 0  # `vf regen-image` runs for this scene


class StageRun(SQLModel, table=True):
    """One row each time a stage starts. Drives resume and progress."""

    __tablename__ = "stage_run"

    id: int | None = Field(default=None, primary_key=True)
    owner_id: str = Field(default="local", index=True)
    project_id: str = Field(index=True)
    stage: str
    status: str = S_RUNNING
    started_at: datetime = Field(default_factory=utcnow)
    ended_at: datetime | None = None
    error: str | None = None


class CostEvent(SQLModel, table=True):
    """One row per provider request attempt, including failed and retried ones."""

    __tablename__ = "cost_event"

    id: int | None = Field(default=None, primary_key=True)
    owner_id: str = Field(default="local", index=True)
    # The web app user the picture was made for; None when run from the terminal. Everyone shares
    # one provider account, so totals go by owner_id and only the per-user limit goes by this.
    user_id: str | None = Field(default=None, index=True)
    project_id: str | None = Field(default=None, index=True)  # None for `vf doctor` checks
    scene_index: int | None = None
    provider: str
    units: float = 1  # how many of `unit` the attempt used, e.g. 150 neurons or 1 image
    unit: str = "image"
    # True when `units` is a guess: Cloudflare does not report Neurons per call.
    estimated: bool = False
    cost_usd: float
    attempt: int = 1
    outcome: str = OK
    # Content hash of what was requested, so a paid result is never requested twice.
    content_key: str | None = Field(default=None, index=True)
    note: str | None = None
    created_at: datetime = Field(default_factory=utcnow, index=True)
