"""Project, scene and stage state in the database. Stages call these; nothing here
touches media files."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlmodel import Session, select

from vidforge.config import Settings
from vidforge.db import engine
from vidforge.models import (
    OK,
    P_DRAFT,
    S_DONE,
    S_INTERRUPTED,
    S_RUNNING,
    CostEvent,
    ProjectRow,
    SceneRow,
    StageRun,
    utcnow,
)
from vidforge.project import Project


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def register_project(settings: Settings, project: Project, status: str | None = None) -> ProjectRow:
    """Create the project row from project.json if it is missing; optionally set its status."""
    with Session(engine(settings)) as s:
        row = s.get(ProjectRow, project.id)
        if row is None:
            meta = project.meta
            row = ProjectRow(
                id=project.id,
                owner_id=meta.get("owner_id", settings.owner_id),
                brand=meta["brand"],
                topic=meta["topic"],
                status=status or P_DRAFT,
                created_at=datetime.fromisoformat(meta["created_at"]),
            )
        elif status is not None:
            row.status = status
        s.add(row)
        s.commit()
        s.refresh(row)
        return row


def set_project_status(settings: Settings, project_id: str, status: str) -> None:
    with Session(engine(settings)) as s:
        row = s.get(ProjectRow, project_id)
        if row is not None:
            row.status = status
            s.add(row)
            s.commit()


def accept_images(settings: Settings, project_id: str, key: str) -> None:
    with Session(engine(settings)) as s:
        row = s.get(ProjectRow, project_id)
        row.images_accepted_key = key
        row.images_accepted_at = utcnow()
        s.add(row)
        s.commit()


def images_accepted_key(settings: Settings, project_id: str) -> str | None:
    with Session(engine(settings)) as s:
        row = s.get(ProjectRow, project_id)
        return row.images_accepted_key if row else None


def regen_count(settings: Settings, project_id: str, index: int) -> int:
    with Session(engine(settings)) as s:
        row = s.exec(
            select(SceneRow).where(SceneRow.project_id == project_id, SceneRow.index == index)
        ).first()
        return row.regen_count if row else 0


def list_projects(settings: Settings, status: str | None = None) -> list[ProjectRow]:
    with Session(engine(settings)) as s:
        q = select(ProjectRow).where(ProjectRow.owner_id == settings.owner_id)
        if status:
            q = q.where(ProjectRow.status == status)
        return list(s.exec(q.order_by(ProjectRow.created_at)).all())


def update_scene(settings: Settings, project_id: str, index: int, **fields) -> None:
    with Session(engine(settings)) as s:
        row = s.exec(
            select(SceneRow).where(SceneRow.project_id == project_id, SceneRow.index == index)
        ).first()
        if row is None:
            row = SceneRow(owner_id=settings.owner_id, project_id=project_id, index=index)
        for name, value in fields.items():
            setattr(row, name, value)
        s.add(row)
        s.commit()


def scenes(settings: Settings, project_id: str) -> list[SceneRow]:
    with Session(engine(settings)) as s:
        return list(
            s.exec(select(SceneRow).where(SceneRow.project_id == project_id).order_by(SceneRow.index)).all()
        )


def trim_scenes(settings: Settings, project_id: str, count: int) -> None:
    """Drop rows for scenes that no longer exist after the script got shorter."""
    with Session(engine(settings)) as s:
        for row in s.exec(
            select(SceneRow).where(SceneRow.project_id == project_id, SceneRow.index > count)
        ).all():
            s.delete(row)
        s.commit()


def forget_project(settings: Settings, project_id: str) -> None:
    """Drops a deleted project's rows. The cost ledger stays, so the day's picture count is right."""
    with Session(engine(settings)) as s:
        for table in (SceneRow, StageRun):
            for row in s.exec(select(table).where(table.project_id == project_id)).all():
                s.delete(row)
        project = s.get(ProjectRow, project_id)
        if project is not None:
            s.delete(project)
        s.commit()


def close_interrupted(settings: Settings, project_id: str) -> int:
    """A stage still marked running when a new run starts means the last process died."""
    with Session(engine(settings)) as s:
        stale = s.exec(
            select(StageRun).where(StageRun.project_id == project_id, StageRun.status == S_RUNNING)
        ).all()
        for row in stale:
            row.status = S_INTERRUPTED
            row.ended_at = utcnow()
            row.error = "the process stopped before this stage finished"
            s.add(row)
        s.commit()
        return len(stale)


def start_stage(settings: Settings, project_id: str, stage: str) -> int:
    with Session(engine(settings)) as s:
        row = StageRun(owner_id=settings.owner_id, project_id=project_id, stage=stage)
        s.add(row)
        s.commit()
        s.refresh(row)
        return row.id


def finish_stage(settings: Settings, run_id: int, status: str = S_DONE, error: str | None = None) -> None:
    with Session(engine(settings)) as s:
        row = s.get(StageRun, run_id)
        row.status = status
        row.ended_at = utcnow()
        row.error = error[:1000] if error else None
        s.add(row)
        s.commit()


def latest_stage_runs(settings: Settings, project_id: str) -> dict[str, StageRun]:
    """The most recent run of each stage."""
    with Session(engine(settings)) as s:
        rows = s.exec(
            select(StageRun).where(StageRun.project_id == project_id).order_by(StageRun.id)
        ).all()
    return {row.stage: row for row in rows}


def stage_seconds(run: StageRun) -> float | None:
    if run.ended_at is None:
        return None
    return (_aware(run.ended_at) - _aware(run.started_at)).total_seconds()


def paid_result_recorded(settings: Settings, project_id: str, scene_index: int, content_key: str) -> bool:
    """True if the ledger already holds a successful request for exactly this content."""
    with Session(engine(settings)) as s:
        return (
            s.exec(
                select(CostEvent.id).where(
                    CostEvent.project_id == project_id,
                    CostEvent.scene_index == scene_index,
                    CostEvent.content_key == content_key,
                    CostEvent.outcome == OK,
                )
            ).first()
            is not None
        )
