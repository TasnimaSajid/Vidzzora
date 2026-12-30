"""Read-side of the cost ledger, behind `vf cost`."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone

from sqlmodel import Session, select

from vidforge.config import Settings
from vidforge.db import engine
from vidforge.models import OK, CostEvent
from vidforge.quota import NEURON, neurons_used_today


@dataclass
class ProviderSpend:
    provider: str
    unit: str
    calls: int = 0  # every request attempt
    failed_attempts: int = 0  # attempts that did not return a usable result
    units: float = 0.0  # measured or exact
    estimated_units: float = 0.0  # estimates
    cost_usd: float = 0.0


@dataclass
class CostSummary:
    scope: str
    providers: list[ProviderSpend] = field(default_factory=list)
    month: str = ""
    month_usd: float = 0.0
    neurons_today: float = 0.0
    free_neurons_per_day: float = 0.0

    @property
    def total_usd(self) -> float:
        return sum(p.cost_usd for p in self.providers)


def summarize(settings: Settings, project_id: str | None = None, now: datetime | None = None) -> CostSummary:
    now = now or datetime.now(timezone.utc)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    with Session(engine(settings)) as s:
        rows = s.exec(select(CostEvent).where(CostEvent.owner_id == settings.owner_id)).all()

    by: dict[str, ProviderSpend] = {}
    month_usd = 0.0
    for r in rows:
        created = r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=timezone.utc)
        if created >= month_start:
            month_usd += r.cost_usd
        if project_id is not None and r.project_id != project_id:
            continue
        p = by.setdefault(r.provider, ProviderSpend(r.provider, r.unit))
        if r.units:  # attempts that used nothing carry no meaningful unit
            p.unit = r.unit
        p.calls += 1
        p.failed_attempts += r.outcome != OK
        if r.estimated:
            p.estimated_units += r.units
        else:
            p.units += r.units
        p.cost_usd += r.cost_usd
    return CostSummary(
        scope=project_id or "all projects",
        providers=sorted(by.values(), key=lambda p: p.provider),
        month=now.strftime("%Y-%m"),
        month_usd=month_usd,
        neurons_today=neurons_used_today(settings, now),
        free_neurons_per_day=settings.cloudflare_free_neurons_per_day,
    )


def format_summary(c: CostSummary) -> list[str]:
    lines = [f"Spend for {c.scope}"]
    if not c.providers:
        lines.append("  no provider calls recorded")
    for p in c.providers:
        if p.unit == NEURON:
            parts = []
            if p.units or not p.estimated_units:
                parts.append(f"{p.units:,.1f} Neurons")
            if p.estimated_units:
                parts.append(f"about {p.estimated_units:,.0f} Neurons (estimate)")
            amount = " + ".join(parts)
        else:
            total = p.units + p.estimated_units
            amount = f"{total:g} {p.unit}{'s' if total != 1 else ''}"
            if p.estimated_units:
                amount += f" ({p.estimated_units:g} estimated)"
        failed = f", {p.failed_attempts} failed or retried" if p.failed_attempts else ""
        lines.append(f"  {p.provider:<26} {p.calls} request{'s' if p.calls != 1 else ''}{failed}: {amount}, ${p.cost_usd:.4f}")
    lines.append(f"  Total ${c.total_usd:.4f}")
    lines.append(f"Month {c.month}: ${c.month_usd:.4f} across all projects")
    lines.append(
        f"Cloudflare today (UTC): {c.neurons_today:,.1f} of {c.free_neurons_per_day:,.0f} free Neurons by the "
        "ledger (Cloudflare's daily-limit error is the real stop signal)"
    )
    return lines
