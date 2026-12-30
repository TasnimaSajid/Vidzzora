"""Milestone 2: database state, resume without paying twice, budget caps, QA, clean."""

import json
import os
import subprocess
import sys
import time

import pytest
import soundfile as sf
from pydantic import SecretStr
from sqlmodel import Session, select
from typer.testing import CliRunner

from tests.conftest import requires_ffmpeg
from tests.helpers import accept_images, long_script, make_project, quiet, run_to_end
from tests.test_cloudflare import mock_client, ok
from vidforge import state
from vidforge.budget import BudgetStop, check_budget
from vidforge.clean import CleanRefused, clean
from vidforge.cli import app
from vidforge.db import engine, record_cost
from vidforge.models import CostEvent
from vidforge.pipeline import PipelineError, images
from vidforge.pipeline.qa import QAFailed
from vidforge.pipeline.runner import STAGE_NAMES, make_context, run_pipeline
from vidforge.project import Cache
from vidforge.providers.image.cloudflare_flux2_klein4b import CloudflareFlux2Klein4B
from vidforge.providers.image.fake import FakeImage
from vidforge.status import estimate, estimate_lines, project_lines, stage_lines


def ledger(settings):
    with Session(engine(settings)) as s:
        return s.exec(select(CostEvent).order_by(CostEvent.id)).all()


class CountingKlein(CloudflareFlux2Klein4B):
    """A klein provider on a mocked transport that can die mid-run like a killed process."""

    def __init__(self, die_after: int | None = None):
        self.requests: list = []
        self.die_after = die_after
        super().__init__("acct", SecretStr("tok"), client=mock_client(_Endless(), self.requests))

    def generate(self, *a, **kw):
        if self.die_after is not None and len(self.requests) >= self.die_after:
            raise KeyboardInterrupt  # stands in for the process being killed
        return super().generate(*a, **kw)


class _Endless(list):
    def pop(self, _i=0):
        return ok()


@pytest.fixture
def only_images(monkeypatch):
    """Run just the image stage through the real runner."""
    from vidforge.pipeline import runner

    monkeypatch.setattr(runner, "STAGES", [("images", images.run)])


# --- database state ------------------------------------------------------------------


def test_stage_runs_scenes_and_status_are_recorded(settings):
    project = make_project(settings, approved=False)
    assert state.register_project(settings, project).status == "draft"
    from vidforge.approval import approve

    approve(settings, project)
    run_pipeline(settings, project.id, until="voice", fake=True, log=quiet)

    runs = state.latest_stage_runs(settings, project.id)
    assert list(runs) == ["voice"]
    assert runs["voice"].status == "done" and runs["voice"].ended_at is not None
    rows = state.scenes(settings, project.id)
    assert [r.index for r in rows] == list(range(1, 9))
    assert all(r.narration_hash and r.audio_path == f"audio/scene_{r.index:03d}.wav" for r in rows)
    assert all(r.duration_s and r.owner_id == "local" for r in rows)
    assert state.list_projects(settings)[0].status == "approved"  # stopped early with --until

    text = "\n".join(stage_lines(settings, project.id))
    assert "voice     done" in text and "images    not run yet" in text
    assert "8 known, 8 with audio, 0 with an image" in text
    assert project.id in "\n".join(project_lines(settings))


def test_stage_failure_sets_status_and_error(settings, monkeypatch):
    project = make_project(settings)
    from vidforge.pipeline import runner

    def boom(ctx):
        raise PipelineError("disk full")

    monkeypatch.setattr(runner, "STAGES", [("voice", runner.voice.run), ("images", boom)])
    with pytest.raises(PipelineError, match="disk full"):
        run_pipeline(settings, project.id, fake=True, log=quiet)
    runs = state.latest_stage_runs(settings, project.id)
    assert (runs["images"].status, runs["images"].error) == ("failed", "PipelineError: disk full")
    assert state.list_projects(settings)[0].status == "failed"
    assert "disk full" in "\n".join(stage_lines(settings, project.id))


# --- resume without paying twice -----------------------------------------------------


def test_killed_mid_images_then_resumed_never_requests_an_image_twice(settings, monkeypatch, only_images):
    project = make_project(settings, long_script(80))
    settings.image_concurrency = 4
    first = CountingKlein(die_after=30)
    monkeypatch.setattr(images, "get_image", lambda name, s: first)
    with pytest.raises(KeyboardInterrupt):
        run_pipeline(settings, project.id, log=quiet)
    done_first = len(first.requests)
    assert 30 <= done_first < 80
    assert state.latest_stage_runs(settings, project.id)["images"].status == "interrupted"

    second = CountingKlein()
    monkeypatch.setattr(images, "get_image", lambda name, s: second)
    log: list[str] = []
    run_pipeline(settings, project.id, log=log.append)

    assert done_first + len(second.requests) == 80  # every image requested exactly once
    rows = [r for r in ledger(settings) if r.outcome == "ok"]
    assert sorted(r.scene_index for r in rows) == list(range(1, 81))
    assert all(r.content_key for r in rows)
    assert all(project.image(i).exists() for i in range(1, 81))
    assert state.latest_stage_runs(settings, project.id)["images"].status == "done"


def test_image_paid_for_but_not_yet_cached_is_adopted_from_the_ledger(settings, monkeypatch, only_images):
    """The process dies after the image is saved and logged, before cache.json is updated."""
    project = make_project(settings)
    first = CountingKlein()
    monkeypatch.setattr(images, "get_image", lambda name, s: first)
    run_pipeline(settings, project.id, log=quiet)
    assert len(first.requests) == 8

    cache_file = project.dir / "cache.json"
    data = json.loads(cache_file.read_text(encoding="utf-8"))
    del data["images/scene_003.png"], data["images/scene_006.png"]
    cache_file.write_text(json.dumps(data), encoding="utf-8")

    second = CountingKlein()
    monkeypatch.setattr(images, "get_image", lambda name, s: second)
    log: list[str] = []
    run_pipeline(settings, project.id, log=log.append)
    assert second.requests == []
    assert sum("recovered from the ledger" in line for line in log) == 2
    assert Cache(project).is_fresh(project.image(3), images.plan(make_context(settings, project.id, log=quiet))[2][2])


def test_changed_prompt_is_requested_again_even_if_a_file_exists(settings, monkeypatch, only_images):
    project = make_project(settings)
    first = CountingKlein()
    monkeypatch.setattr(images, "get_image", lambda name, s: first)
    run_pipeline(settings, project.id, log=quiet)

    data = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    data["scenes"][1]["image_prompt"] = "a hand placing a coin on a tall stack"
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    second = CountingKlein()
    monkeypatch.setattr(images, "get_image", lambda name, s: second)
    run_pipeline(settings, project.id, log=quiet)
    assert len(second.requests) == 1


# --- budget caps ---------------------------------------------------------------------


class Priced(FakeImage):
    name = "minimax_image01"
    price_per_image_usd = 0.0035

    def __init__(self):
        self.calls = 0

    def generate(self, *a, **kw):
        self.calls += 1
        r = super().generate(*a, **kw)
        return r.__class__(r.path, r.width, r.height, self.price_per_image_usd, "req")


def test_caps_are_read_from_settings(settings):
    check_budget(settings, "p", 0.99)
    with pytest.raises(BudgetStop) as ei:
        check_budget(settings, "p", 1.01)
    assert ei.value.cap_name == "per-video" and "Confirm" in str(ei.value)

    record_cost(settings, provider="minimax_image01", cost_usd=24.5, project_id="other")
    with pytest.raises(BudgetStop) as ei:
        check_budget(settings, "p", 0.60)
    assert ei.value.cap_name == "monthly" and ei.value.spent_usd == pytest.approx(24.5)
    check_budget(settings, "p", 0.0)  # free work is never blocked


def test_image_stage_stops_at_the_cap_before_spending_and_continues_when_confirmed(settings, monkeypatch, only_images):
    project = make_project(settings, long_script(80))
    provider = Priced()
    monkeypatch.setattr(images, "get_image", lambda name, s: provider)
    settings.image_provider_override = "minimax_image01"
    settings.minimax_api_key = SecretStr("k")

    settings.budget_per_video_usd = 0.20  # 80 images at $0.0035 = $0.28
    with pytest.raises(BudgetStop):
        run_pipeline(settings, project.id, log=quiet)
    assert provider.calls == 0 and ledger(settings) == []
    assert state.latest_stage_runs(settings, project.id)["images"].status == "paused"
    assert state.list_projects(settings)[0].status == "paused"

    run_pipeline(settings, project.id, allow_over_budget=True, log=quiet)
    assert provider.calls == 80
    assert sum(r.cost_usd for r in ledger(settings)) == pytest.approx(0.28)


def test_default_cap_allows_a_normal_paid_video(settings, monkeypatch, only_images):
    project = make_project(settings, long_script(80))
    provider = Priced()
    monkeypatch.setattr(images, "get_image", lambda name, s: provider)
    settings.image_provider_override = "minimax_image01"
    settings.minimax_api_key = SecretStr("k")
    run_pipeline(settings, project.id, log=quiet)  # $0.28 is under the $1.00 cap
    assert provider.calls == 80


# --- estimate ------------------------------------------------------------------------


def test_estimate_calls_no_provider(settings):
    settings.cloudflare_account_id, settings.cloudflare_api_token = "acct", SecretStr("tok")
    project = make_project(settings, long_script(80), approved=False)
    e = estimate(settings, project.id)
    assert (e.scenes, e.images_to_generate, e.provider) == (80, 80, "cloudflare_flux2_klein4b")
    assert e.neurons == pytest.approx(8_336) and e.image_cost_usd == 0  # 80 x 104.2
    assert 12 < e.expected_seconds / 60 < 16  # about 2,000 words at the tests' 150 a minute
    text = "\n".join(estimate_lines(settings, project.id))
    assert "8,336.0 Neurons" in text
    assert "daily limit" not in text  # fits inside the free 10,000
    assert ledger(settings) == []


# --- QA and clean --------------------------------------------------------------------


@requires_ffmpeg
def test_qa_report_clean_and_qa_failure(settings):
    settings.encoder = "libx264"
    project = make_project(settings)

    with pytest.raises(CleanRefused, match="no final.mp4"):
        clean(project)

    run_to_end(settings, project.id, fake=True, log=quiet)
    assert STAGE_NAMES[-1] == "qa"
    report = json.loads((project.dir / "qa_report.json").read_text(encoding="utf-8"))
    by = {c["name"]: c for c in report["checks"]}
    assert report["passed"] is True
    assert {"scene files", "length", "format", "plays through", "loudness", "captions", "thumbnails", "metadata", "disk"} <= set(by)
    for name in ("scene files", "length", "format", "plays through", "captions", "disk"):
        assert by[name]["status"] == "pass", by[name]
    assert by["loudness"]["status"] == "pass", by["loudness"]  # normalised in the final pass (M4)
    assert by["thumbnails"]["status"] == "pass" and by["metadata"]["status"] == "pass"
    assert state.list_projects(settings)[0].status == "rendered"
    assert state.latest_stage_runs(settings, project.id)["qa"].status == "done"
    assert all(r.clip_path for r in state.scenes(settings, project.id))

    result = clean(project)
    assert set(result.removed) == {"clips/", "fonts/", "music/", "clips.txt", "narration.wav"}
    assert result.freed_bytes > 0
    kept = {p.name for p in project.dir.iterdir()}
    assert {"script.json", "audio", "images", "final.mp4", "qa_report.json"} <= kept
    assert "clips" not in kept

    # After cleaning, a run rebuilds what it needs and passes again, for free.
    run_to_end(settings, project.id, fake=True, log=quiet)
    assert json.loads((project.dir / "qa_report.json").read_text(encoding="utf-8"))["passed"] is True

    # A final video that is too short fails QA and blocks cleaning.
    short = project.dir / "final.mp4"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", "final.mp4", "-t", "5", "-c", "copy", "short.mp4"],
        cwd=project.dir, check=True,
    )
    short.unlink()
    (project.dir / "short.mp4").rename(short)
    from vidforge.pipeline import qa as qa_stage

    with pytest.raises(QAFailed, match="length"):
        qa_stage.run(make_context(settings, project.id, fake=True, log=quiet))
    report = json.loads((project.dir / "qa_report.json").read_text(encoding="utf-8"))
    assert report["passed"] is False
    with pytest.raises(CleanRefused, match="did not pass QA"):
        clean(project)
    assert clean(project, force=True).removed


def test_cli_status_estimate_clean(home, monkeypatch):
    runner = CliRunner()
    monkeypatch.setenv("VF_ENCODER", "libx264")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acct")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "tok")
    assert "no projects yet" in runner.invoke(app, ["status"]).stdout
    project_id = runner.invoke(app, ["new", "money-stories", "Status test"]).stdout.strip()
    assert "draft" in runner.invoke(app, ["status"]).stdout
    pdir = home / "data" / "projects" / project_id
    (pdir / "script.json").write_text(json.dumps(long_script(12)), encoding="utf-8")

    r = runner.invoke(app, ["estimate", project_id])
    assert r.exit_code == 0 and "scenes: 12" in r.stdout and "1,250.4 Neurons" in r.stdout
    r = runner.invoke(app, ["status", project_id])
    assert r.exit_code == 0 and "voice     not run yet" in r.stdout
    assert runner.invoke(app, ["status", "nope"]).exit_code == 1
    r = runner.invoke(app, ["clean", project_id])
    assert r.exit_code == 1  # nothing rendered yet


# --- the 80-scene acceptance run (slow; set VF_SLOW_TESTS=1) --------------------------


@pytest.mark.slow
@requires_ffmpeg
def test_80_scene_render_survives_being_killed(settings, home):
    """Renders 80 scenes end to end on fake providers in a real `vf` process, kills the
    process mid-render, runs it again and checks it finishes without redoing finished clips."""
    project = make_project(settings, long_script(80))
    vf = [sys.executable, "-m", "vidforge.cli", "run", project.id, "--fake"]
    env = {**os.environ, "VF_HOME": str(home), "VF_ENCODER": os.environ.get("VF_SLOW_ENCODER", "libx264")}

    # Gate 2 first: the run stops for review, the owner accepts, then the render starts.
    gate = subprocess.run(vf, env=env, capture_output=True, text=True)
    assert gate.returncode == 6, gate.stdout[-1000:] + gate.stderr[-1000:]
    accept_images(settings, project.id)

    started = time.perf_counter()
    proc = subprocess.Popen(vf, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    clips_dir = project.dir / "clips"
    while proc.poll() is None and len(list(clips_dir.glob("scene_*.mp4"))) < 20:
        time.sleep(0.5)
    assert proc.poll() is None, "the run finished before it could be killed"
    # Kill the whole process tree, as closing the terminal would: FFmpeg children included.
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
    proc.wait()

    cache = json.loads((project.dir / "cache.json").read_text(encoding="utf-8"))
    finished = sorted(k for k in cache if k.startswith("clips/"))
    assert 0 < len(finished) < 80
    stamps = {k: (project.dir / k).stat().st_mtime_ns for k in finished}
    assert not (project.dir / "final.mp4").exists()

    done = subprocess.run(vf, env=env, capture_output=True, text=True)
    total = time.perf_counter() - started
    assert done.returncode == 0, done.stdout[-2000:] + done.stderr[-2000:]
    assert "resuming" in done.stdout
    assert all((project.dir / k).stat().st_mtime_ns == stamp for k, stamp in stamps.items())

    report = json.loads((project.dir / "qa_report.json").read_text(encoding="utf-8"))
    assert report["passed"] is True, report
    narration = sf.info(project.dir / "narration.wav").duration
    assert narration > 8 * 60
    runs = state.latest_stage_runs(settings, project.id)
    assert all(runs[name].status == "done" for name in STAGE_NAMES)
    assert ledger(settings) == []
    print(f"\n80 scenes, {narration / 60:.1f} min video, killed once: {total / 60:.1f} min wall clock, "
          f"{len(finished)} clips survived the kill")
