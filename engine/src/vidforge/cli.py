"""The `vf` command. Keep this file thin: parse arguments, call library code, print."""

from __future__ import annotations

import sys
from typing import Optional

import typer

from vidforge import __version__
from vidforge.config import load_settings
from vidforge.doctor import Check, Status, run_checks

app = typer.Typer(help="vidforge: approved script in, narrated video out.", no_args_is_help=True)

_MARK = {
    Status.OK: typer.style("  ok ", fg="green"),
    Status.WARN: typer.style(" warn", fg="yellow"),
    Status.FAIL: typer.style(" FAIL", fg="red", bold=True),
    Status.SKIP: typer.style(" skip", fg="cyan"),
}


def _fail(message: str, code: int = 1) -> None:
    typer.secho(message, fg="red", err=True)
    raise typer.Exit(code)


@app.callback()
def _main() -> None:
    pass


@app.command()
def version() -> None:
    """Print the vidforge version."""
    typer.echo(__version__)


@app.command()
def doctor(
    paid_image: bool = typer.Option(
        False, "--paid-image", help="Request one real image from the default image provider."
    ),
    redetect_encoder: bool = typer.Option(
        False, "--redetect-encoder", help="Re-run encoder detection even if one is configured."
    ),
) -> None:
    """Check FFmpeg, libass, the encoder, Kokoro, the image provider and free disk space."""
    settings = load_settings()

    def show(c: Check) -> None:
        typer.echo(f"{_MARK[c.status]}  {c.name:<10} {c.detail}")

    results = run_checks(settings, paid_image=paid_image, redetect_encoder=redetect_encoder, on_check=show)
    if any(c.status is Status.FAIL for c in results):
        raise typer.Exit(1)


@app.command()
def new(brand: str, topic: str) -> None:
    """Create a project folder for BRAND and TOPIC, and print the project id."""
    from vidforge import state
    from vidforge.brands import load_brand
    from vidforge.project import new_project

    settings = load_settings()
    try:
        load_brand(settings, brand)
    except (FileNotFoundError, ValueError) as exc:
        _fail(str(exc))
    project = new_project(settings, brand, topic)
    state.register_project(settings, project)
    typer.echo(project.id)


@app.command()
def lint(project: str) -> None:
    """Validate script.json against the schema and the script rules."""
    from pydantic import ValidationError

    from vidforge.lint import errors, lint_project
    from vidforge.project import get_project
    from vidforge.script import load_script

    settings = load_settings()
    try:
        target = get_project(settings, project)
        script = load_script(target.dir)
        issues = lint_project(settings, target)
    except FileNotFoundError as exc:
        _fail(str(exc))
    except ValidationError as exc:
        _fail(f"script.json does not match the schema:\n{exc}")
    for issue in issues:
        typer.echo(str(issue))
    bad = errors(issues)
    if bad:
        _fail(f"{len(bad)} error{'s' if len(bad) != 1 else ''} found")
    warn = len(issues) - len(bad)
    typer.echo(
        f"ok: {len(script.scenes)} scenes, {script.word_count} words"
        + (f", {warn} warning{'s' if warn != 1 else ''}" if warn else "")
    )


@app.command()
def approve(project: str) -> None:
    """Record the owner's approval. Refuses if lint fails or any source is unchecked."""
    from vidforge import state
    from vidforge.approval import ApprovalRefused
    from vidforge.models import P_APPROVED
    from vidforge.approval import approve as do_approve
    from vidforge.project import get_project

    _require_owner_terminal("vf approve")
    settings = load_settings()
    try:
        target = get_project(settings, project)
        do_approve(settings, target)
        state.register_project(settings, target, status=P_APPROVED)
    except FileNotFoundError as exc:
        _fail(str(exc))
    except ApprovalRefused as exc:
        for reason in exc.reasons:
            typer.echo(reason)
        _fail("not approved")
    typer.echo(f"approved {project}")


def _is_interactive() -> bool:
    return sys.stdin.isatty()


def _require_owner_terminal(command: str) -> None:
    """Approving and accepting are the owner's own acts, so they need a person at a terminal.
    Scripts and agents run without one and are refused."""
    if not _is_interactive():
        _fail(f"{command} only runs from an interactive terminal; it is the owner's step")


@app.command()
def check(
    project: str,
    ids: Optional[list[str]] = typer.Argument(None, help="Source ids to mark as checked, e.g. c1 c2 c3."),
    list_: bool = typer.Option(False, "--list", help="Show the sources that are still unchecked."),
    from_report: bool = typer.Option(
        False, "--from-report", help="Mark only the clean matches in factcheck_report.json, list the rest."
    ),
) -> None:
    """Mark the sources you have read as checked. Only the owner runs this, never an agent."""
    from vidforge.approval import NoReport, UnknownSources, mark_checked, mark_from_report, unchecked_sources
    from vidforge.project import get_project

    settings = load_settings()
    try:
        target = get_project(settings, project)
        if from_report:
            if ids or list_:
                _fail("--from-report takes no source ids and no --list")
            _require_owner_terminal("vf check --from-report")
            newly, groups = mark_from_report(target)
            typer.echo(f"checked from the report (supported, source opened directly): "
                       f"{', '.join(newly) if newly else 'none new'}")
            for label in ("flagged", "stale", "missing"):
                for src, _entry, why in groups[label]:
                    typer.echo(f"check by hand: {src.id} ({why}): {src.claim}\n    {src.url}")
            remaining = unchecked_sources(target)
            typer.echo(f"{len(remaining)} still unchecked" if remaining else "all sources are checked")
            return
        if list_ or not ids:
            if ids:
                _fail("use either --list or source ids, not both")
            remaining = unchecked_sources(target)
            if not remaining:
                typer.echo("all sources are checked")
            for src in remaining:
                typer.echo(f"{src.id}: {src.claim}\n    {src.url}")
            if remaining:
                typer.echo(f"{len(remaining)} unchecked")
            return
        # Marking is the owner's own act, so it needs a person at a terminal. Scripts and
        # agents run without one and are refused.
        if not _is_interactive():
            _fail("vf check only marks sources from an interactive terminal; it is the owner's step")
        newly, already = mark_checked(target, ids)
    except (FileNotFoundError, NoReport) as exc:
        _fail(str(exc))
    except UnknownSources as exc:
        _fail(f"{exc}. Nothing was changed.")
    if newly:
        typer.echo(f"checked: {', '.join(newly)}")
    if already:
        typer.echo(f"already checked: {', '.join(already)}")
    remaining = unchecked_sources(target)
    typer.echo(f"{len(remaining)} still unchecked" if remaining else "all sources are checked")


@app.command()
def run(
    project: str,
    until: Optional[str] = typer.Option(None, "--until", help="Stop after this stage."),
    fake: bool = typer.Option(False, "--fake", help="Use the fake providers: spends nothing."),
    yes: bool = typer.Option(False, "--yes", help="Confirm going past a budget cap without being asked."),
) -> None:
    """Run the pipeline from the first incomplete piece of work."""
    from vidforge.budget import BudgetStop
    from vidforge.pipeline import NotApproved, PipelineError, PipelinePaused
    from vidforge.pipeline.qa import QAFailed
    from vidforge.pipeline.review import ReviewNeeded
    from vidforge.pipeline.runner import run_pipeline
    from vidforge.render.ffmpeg import FFmpegError

    settings = load_settings()
    allow_over_budget = yes
    while True:
        try:
            run_pipeline(
                settings, project, until=until, fake=fake, allow_over_budget=allow_over_budget, log=typer.echo
            )
            break
        except NotApproved as exc:
            _fail(str(exc), code=3)
        except BudgetStop as exc:
            typer.secho(str(exc), fg="yellow", err=True)
            if not sys.stdin.isatty() or not typer.confirm("Spend it and continue?", default=False):
                typer.secho("stopped at the budget cap. Re-run with --yes to confirm.", fg="yellow", err=True)
                raise typer.Exit(4) from exc
            allow_over_budget = True
        except ReviewNeeded as exc:
            typer.secho(str(exc), fg="cyan", err=True)
            raise typer.Exit(6) from exc
        except PipelinePaused as exc:
            typer.secho(f"paused: {exc}", fg="yellow", err=True)
            raise typer.Exit(2) from exc
        except QAFailed as exc:
            _fail(str(exc), code=5)
        except (PipelineError, FFmpegError, FileNotFoundError, ValueError) as exc:
            _fail(str(exc))
    typer.echo("done")


@app.command()
def serve(
    fake: bool = typer.Option(False, "--fake", help="Use the fake voice and image providers: spends nothing."),
) -> None:
    """Start the local automation API for the web app (127.0.0.1:8765 by default)."""
    from vidforge.api import serve as run_server

    settings = load_settings()
    typer.echo(f"vidforge API on http://{settings.api_host}:{settings.api_port}/api/v1  (Ctrl+C stops it)")
    run_server(settings, fake=fake)


@app.command("accept-images")
def accept_images(project: str) -> None:
    """Gate 2: record that you have reviewed and accept the current scene images."""
    from vidforge import review
    from vidforge.pipeline import NotApproved
    from vidforge.pipeline.runner import make_context

    _require_owner_terminal("vf accept-images")
    settings = load_settings()
    try:
        ctx = make_context(settings, project, log=typer.echo)
        ctx.require_approved()
        review.accept(ctx)
    except (FileNotFoundError, NotApproved, review.ImagesMissing) as exc:
        _fail(str(exc))
    typer.echo(f"accepted {len(ctx.script.scenes)} images for {project}. Run: vf run {project}")


@app.command("regen-image")
def regen_image(
    project: str,
    scene: int,
    prompt: Optional[str] = typer.Option(None, "--prompt", help="Replace the scene's image prompt first."),
    force: bool = typer.Option(False, "--force", help="Allow more than 3 regenerations of this scene."),
    fake: bool = typer.Option(False, "--fake", help="Use the fake image provider: spends nothing."),
    yes: bool = typer.Option(False, "--yes", help="Confirm going past a budget cap."),
) -> None:
    """Regenerate one scene image and refresh the contact sheet."""
    from vidforge.budget import BudgetStop
    from vidforge.pipeline import NotApproved, PipelineError, PipelinePaused
    from vidforge.regen import regen_image as do_regen

    settings = load_settings()
    try:
        do_regen(settings, project, scene, prompt=prompt, force=force, fake=fake,
                 allow_over_budget=yes, log=typer.echo)
    except NotApproved as exc:
        _fail(str(exc), code=3)
    except BudgetStop as exc:
        _fail(f"{exc} Re-run with --yes to confirm.", code=4)
    except PipelinePaused as exc:
        typer.secho(f"paused: {exc}", fg="yellow", err=True)
        raise typer.Exit(2) from exc
    except (PipelineError, FileNotFoundError, ValueError) as exc:
        _fail(str(exc))


@app.command()
def status(project: Optional[str] = typer.Argument(None)) -> None:
    """Show stage progress and errors for PROJECT, or list all projects."""
    from vidforge.status import project_lines, stage_lines

    settings = load_settings()
    try:
        lines = stage_lines(settings, project) if project else project_lines(settings)
    except FileNotFoundError as exc:
        _fail(str(exc))
    for line in lines:
        typer.echo(line)


@app.command()
def estimate(project: str) -> None:
    """Print scene count, expected image cost and expected length. Calls no provider."""
    from pydantic import ValidationError

    from vidforge.status import estimate_lines

    try:
        lines = estimate_lines(load_settings(), project)
    except (FileNotFoundError, ValueError, ValidationError) as exc:
        _fail(str(exc))
    for line in lines:
        typer.echo(line)


@app.command()
def clean(
    project: str,
    force: bool = typer.Option(False, "--force", help="Clean even without a render that passed QA."),
) -> None:
    """Delete intermediates. Keeps the script, audio, images and final video."""
    from vidforge.clean import CleanRefused
    from vidforge.clean import clean as do_clean
    from vidforge.project import get_project

    try:
        result = do_clean(get_project(load_settings(), project), force=force)
    except (FileNotFoundError, CleanRefused) as exc:
        _fail(str(exc))
    removed = ", ".join(result.removed) or "nothing to remove"
    typer.echo(f"removed: {removed}")
    typer.echo(f"freed {result.freed_bytes / 1e6:,.1f} MB; {result.kept_bytes / 1e6:,.1f} MB kept")


@app.command()
def cost(project: Optional[str] = typer.Argument(None)) -> None:
    """Show spend per video and per month. Neuron figures are estimates."""
    from vidforge.cost import format_summary, summarize

    for line in format_summary(summarize(load_settings(), project)):
        typer.echo(line)


@app.command("fetch-sources")
def fetch_sources(project: str) -> None:
    """Download the text of every source URL, for the copying check in vf lint."""
    import os

    from vidforge.copycheck import fetch_sources as do_fetch
    from vidforge.project import get_project
    from vidforge.script import load_script

    settings = load_settings()
    try:
        target = get_project(settings, project)
        script = load_script(target.dir)
    except FileNotFoundError as exc:
        _fail(str(exc))
    contact = os.environ.get("VF_FETCH_CONTACT", "").strip()
    agent = "vidforge/0.1 (local research tool" + (f"; {contact})" if contact else ")")
    results = do_fetch(target.dir, script, agent)
    for r in results:
        typer.echo(f"{r.id}: {r.status} ({r.detail}) {r.url}")
    ok = sum(r.status == "ok" for r in results)
    typer.echo(f"{ok} of {len(results)} fetched; the rest are not compared for copying")


@app.command("factcheck-template")
def factcheck_template(project: str) -> None:
    """Print a factcheck_report.json skeleton with each claim's key, for /fact-check to fill."""
    from vidforge.factcheck import template_json
    from vidforge.project import get_project
    from vidforge.script import load_script

    settings = load_settings()
    try:
        target = get_project(settings, project)
        typer.echo(template_json(load_script(target.dir), target.id))
    except FileNotFoundError as exc:
        _fail(str(exc))


@app.command()
def report(project: str) -> None:
    """Build review_report.html from every check, flagged items first."""
    from pydantic import ValidationError

    from vidforge.project import get_project
    from vidforge.review_report import REPORT_FILE, build_report

    settings = load_settings()
    try:
        target = get_project(settings, project)
        flagged = build_report(settings, target)
    except (FileNotFoundError, ValidationError) as exc:
        _fail(str(exc))
    typer.echo(f"{flagged} item(s) to look at: {target.dir / REPORT_FILE}")


@app.command("measure-voice")
def measure_voice(
    brand: str,
    speed: Optional[float] = typer.Option(None, "--speed", help="Speed to measure (default: the brand's)."),
    from_project: Optional[str] = typer.Option(
        None, "--from-project", help="Use a voiced project's real audio instead of a test passage."
    ),
    save: bool = typer.Option(True, "--save/--no-save", help="Write the rate into the brand profile."),
) -> None:
    """Measure how many words a minute the brand's voice speaks, and store it for lint."""
    from vidforge.brands import brand_file, load_brand
    from vidforge.pacing import measure_from_project, save_measured_wpm
    from vidforge.pacing import measure_voice as do_measure

    settings = load_settings()
    try:
        profile = load_brand(settings, brand)
        if from_project:
            from vidforge.pipeline.runner import make_context

            ctx = make_context(settings, from_project, log=lambda _m: None)
            if ctx.brand.id != brand:
                _fail(f"{from_project} belongs to {ctx.brand.id}, not {brand}")
            m = measure_from_project(ctx.project, ctx.script, profile.voice.voice_id, ctx.voice_speed)
        else:
            m = do_measure(settings, profile, speed)
    except (FileNotFoundError, ValueError) as exc:
        _fail(str(exc))
    typer.echo(
        f"{m.voice_id} at speed {m.speed:g}: {m.words} words in {m.speech_seconds:.1f}s of speech = "
        f"{m.wpm:g} words a minute (took {m.took_seconds:.0f}s)"
    )
    if save:
        save_measured_wpm(brand_file(settings, brand), m.speed, m.wpm)
        typer.echo(f"saved to brands/{brand}.yaml")


@app.command()
def respeed(
    project: str,
    speed: float,
    fake: bool = typer.Option(False, "--fake", help="Use the fake voice: spends nothing."),
) -> None:
    """Re-render an approved project at another voice speed, reusing its images."""
    from vidforge.pipeline import NotApproved, PipelineError, PipelinePaused
    from vidforge.render.ffmpeg import FFmpegError
    from vidforge.respeed import respeed as do_respeed

    settings = load_settings()
    try:
        r = do_respeed(settings, project, speed, fake=fake, log=typer.echo)
    except NotApproved as exc:
        _fail(str(exc), code=3)
    except PipelinePaused as exc:
        typer.secho(f"paused: {exc}", fg="yellow", err=True)
        raise typer.Exit(2) from exc
    except (PipelineError, FFmpegError, FileNotFoundError, ValueError) as exc:
        _fail(str(exc))
    before = f"{r.old_seconds / 60:.2f} min" if r.old_seconds else "not rendered before"
    typer.echo(
        f"speed {r.old_speed:g} -> {r.new_speed:g}: narration {before} -> {r.new_seconds / 60:.2f} min "
        f"(estimate was {r.estimated_seconds / 60:.2f} min)"
    )


if __name__ == "__main__":
    app()
