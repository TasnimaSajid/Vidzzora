"""Read-only views behind `vf status` and `vf estimate`."""

from __future__ import annotations

from dataclasses import dataclass

from vidforge import state
from vidforge.config import Settings
from vidforge.pipeline import RunContext, images
from vidforge.pipeline.runner import STAGE_NAMES, make_context
from vidforge.providers import CLOUDFLARE_PROVIDERS, get_image
from vidforge.project import get_project
from vidforge.quota import neurons_used_today

WORDS_PER_MINUTE = 150


def project_lines(settings: Settings) -> list[str]:
    rows = state.list_projects(settings)
    if not rows:
        return ["no projects yet. Create one with: vf new <brand> \"<topic>\""]
    return [f"{r.status:<10} {r.id}  ({r.brand})" for r in rows]


def stage_lines(settings: Settings, project_id: str) -> list[str]:
    project = get_project(settings, project_id)
    row = state.register_project(settings, project)
    lines = [f"{project.id}: {row.status}  ({row.brand}: {row.topic})"]
    runs = state.latest_stage_runs(settings, project_id)
    for name in STAGE_NAMES:
        run = runs.get(name)
        if run is None:
            lines.append(f"  {name:<9} not run yet")
            continue
        secs = state.stage_seconds(run)
        took = f" in {secs:.0f}s" if secs is not None else ""
        lines.append(f"  {name:<9} {run.status}{took}, started {run.started_at:%Y-%m-%d %H:%M} UTC")
        if run.error:
            lines.append(f"            {run.error}")
    scenes = state.scenes(settings, project_id)
    if scenes:
        lines.append(
            f"  scenes: {len(scenes)} known, {sum(bool(s.audio_path) for s in scenes)} with audio, "
            f"{sum(bool(s.image_path) for s in scenes)} with an image, "
            f"{sum(bool(s.clip_path) for s in scenes)} with a clip"
        )
    return lines


@dataclass
class Estimate:
    scenes: int
    images_to_generate: int
    provider: str
    image_cost_usd: float
    neurons: float | None  # estimate; None for providers not billed in Neurons
    neurons_used_today: float
    expected_seconds: float


def estimate(settings: Settings, project_id: str) -> Estimate:
    ctx: RunContext = make_context(settings, project_id, log=lambda _m: None)
    name = images.provider_name(ctx)
    provider = get_image(name, settings)
    todo = sum(1 for i, _p, key in images.plan(ctx) if not ctx.cache.is_fresh(ctx.project.image(i), key))
    recorded = [s.duration_s for s in state.scenes(settings, project_id) if s.duration_s]
    if len(recorded) == len(ctx.script.scenes):
        seconds = sum(recorded)
    else:
        from vidforge.pacing import estimate_seconds, pace_for

        seconds = estimate_seconds(ctx.script, pace_for(ctx.brand.voice, ctx.voice_speed).wpm)
    is_cf = name in CLOUDFLARE_PROVIDERS
    return Estimate(
        scenes=len(ctx.script.scenes),
        images_to_generate=todo,
        provider=name,
        image_cost_usd=todo * provider.price_per_image_usd,
        neurons=todo * getattr(provider, "neurons_per_image", 0.0) if is_cf else None,
        neurons_used_today=neurons_used_today(settings),
        expected_seconds=seconds,
    )


def estimate_lines(settings: Settings, project_id: str) -> list[str]:
    e = estimate(settings, project_id)
    lines = [
        f"scenes: {e.scenes}",
        f"expected length: {e.expected_seconds / 60:.1f} minutes",
        f"images still to generate: {e.images_to_generate} with {e.provider}",
    ]
    if e.neurons is not None:
        lines.append(
            f"expected image cost: {e.neurons:,.1f} Neurons, $0.00 inside the free allowance"
        )
        lines.append(
            f"Cloudflare today (UTC): {e.neurons_used_today:,.1f} of "
            f"{settings.cloudflare_free_neurons_per_day:,.0f} free Neurons used by the ledger"
        )
        if e.neurons_used_today + e.neurons > settings.cloudflare_free_neurons_per_day:
            lines.append(
                "note: this run may hit Cloudflare's daily limit. If it does, the run "
                "pauses and continues with `vf run` after 00:00 UTC; finished images are kept."
            )
    else:
        lines.append(f"expected image cost: ${e.image_cost_usd:.4f}")
    return lines

