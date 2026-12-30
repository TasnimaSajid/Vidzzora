"""Budget caps. A stage that would push spend past the per-video or the monthly cap stops
and asks for confirmation. Caps apply no matter who started the run."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlmodel import Session, select

from vidforge.config import Settings
from vidforge.db import engine
from vidforge.models import CostEvent
from vidforge.pipeline import PipelinePaused


class BudgetStop(PipelinePaused):
    def __init__(self, cap_name: str, cap_usd: float, spent_usd: float, planned_usd: float):
        super().__init__(
            f"budget cap reached: this step would spend ${planned_usd:.4f} on top of "
            f"${spent_usd:.4f} already spent, over the {cap_name} cap of ${cap_usd:.2f}. "
            "Confirm to continue."
        )
        self.cap_name = cap_name
        self.cap_usd = cap_usd
        self.spent_usd = spent_usd
        self.planned_usd = planned_usd


def spent(settings: Settings, project_id: str | None = None, now: datetime | None = None) -> tuple[float, float]:
    """(spend on this project, spend this calendar month across all projects), in USD."""
    now = now or datetime.now(timezone.utc)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    with Session(engine(settings)) as s:
        rows = s.exec(select(CostEvent).where(CostEvent.owner_id == settings.owner_id)).all()
    project_usd = sum(r.cost_usd for r in rows if project_id is not None and r.project_id == project_id)
    month_usd = 0.0
    for r in rows:
        created = r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=timezone.utc)
        if created >= month_start:
            month_usd += r.cost_usd
    return project_usd, month_usd


def check_budget(settings: Settings, project_id: str, planned_usd: float) -> None:
    """Raise BudgetStop if spending `planned_usd` more would pass either cap."""
    if planned_usd <= 0:
        return
    project_usd, month_usd = spent(settings, project_id)
    if project_usd + planned_usd > settings.budget_per_video_usd + 1e-9:
        raise BudgetStop("per-video", settings.budget_per_video_usd, project_usd, planned_usd)
    if month_usd + planned_usd > settings.budget_per_month_usd + 1e-9:
        raise BudgetStop("monthly", settings.budget_per_month_usd, month_usd, planned_usd)
