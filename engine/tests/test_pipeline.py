"""M1 acceptance on the fake providers: the sample 8-scene script becomes a final.mp4
whose length matches the narration within 0.5 seconds. Costs nothing, needs FFmpeg."""

import json
from pathlib import Path

import pytest
import soundfile as sf
from pydantic import SecretStr
from sqlmodel import Session, select
from typer.testing import CliRunner

from tests.conftest import requires_ffmpeg
from tests.helpers import run_to_end
from tests.test_cloudflare import DAILY_LIMIT, mock_client, ok
from vidforge.approval import approve
from vidforge.cli import app
from vidforge.db import engine
from vidforge.models import CostEvent
from vidforge.pipeline import NotApproved, PipelineError, PipelinePaused, images
from vidforge.pipeline.runner import make_context, run_pipeline
from vidforge.project import new_project
from vidforge.providers.image.cloudflare_flux2_klein4b import CloudflareFlux2Klein4B
from vidforge.render import ffmpeg as ff
from vidforge.timeline import load_timeline

FIXTURE = Path(__file__).parent / "fixtures" / "sample_8_scenes" / "script.json"


@pytest.fixture
def project(settings):
    settings.encoder = "libx264"  # the same on every machine
    p = new_project(settings, "money-stories", "Why small savings grow faster than you expect")
    (p.dir / "script.json").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    return p


def quiet(_msg):
    pass


def test_run_refuses_an_unapproved_script(settings, project):
    with pytest.raises(NotApproved, match="vf approve"):
        run_pipeline(settings, project.id, fake=True, log=quiet)
    assert not (project.dir / "audio").exists()


def test_unknown_stage_name(settings, project):
    approve(settings, project)
    with pytest.raises(PipelineError, match="unknown stage"):
        run_pipeline(settings, project.id, until="upload", fake=True, log=quiet)


@requires_ffmpeg
def test_sample_script_renders_end_to_end(settings, project):
    approve(settings, project)
    log: list[str] = []
    run_to_end(settings, project.id, fake=True, log=log.append)

    # Every scene has audio, an image and a clip.
    for i in range(1, 9):
        assert project.audio(i).exists() and project.image(i).exists() and project.clip(i).exists()

    narration = sf.info(project.dir / "narration.wav").duration
    timings = load_timeline(project.dir)
    assert abs(sum(t.frames for t in timings) / 30 - narration) <= 1 / 30

    final = ff.probe_media(settings.ffmpeg, project.dir / "final.mp4")
    assert (final.width, final.height) == (1920, 1080)
    assert final.fps == pytest.approx(30)
    assert final.video_frames == sum(t.frames for t in timings)  # decodes from start to end
    assert final.audio_duration_s is not None  # has narration
    assert abs(final.duration_s - narration) < 0.5  # the M1 acceptance number

    # Every clip was encoded with the same settings and the right length.
    for t in timings:
        clip = ff.probe_media(settings.ffmpeg, project.clip(t.index))
        assert (clip.width, clip.height, clip.video_frames) == (1920, 1080, t.frames)
        assert clip.audio_duration_s is None

    ass = (project.dir / "captions.ass").read_text(encoding="utf-8")
    assert ass.count("Dialogue:") >= 16 and "Two friends start saving" in ass
    assert (project.dir / "fonts" / "Montserrat-Bold.ttf").exists()

    # Fake providers spend nothing and write nothing to the ledger.
    with Session(engine(settings)) as s:
        assert s.exec(select(CostEvent)).all() == []

    # Running again does no work.
    stamps = {p.name: p.stat().st_mtime_ns for p in (project.dir / "clips").glob("*.mp4")}
    final_stamp = (project.dir / "final.mp4").stat().st_mtime_ns
    again: list[str] = []
    run_pipeline(settings, project.id, fake=True, log=again.append)
    assert any("8 cached" in line for line in again)
    assert any("all 8 cached" in line for line in again)
    assert any("up to date" in line for line in again)
    assert stamps == {p.name: p.stat().st_mtime_ns for p in (project.dir / "clips").glob("*.mp4")}
    assert final_stamp == (project.dir / "final.mp4").stat().st_mtime_ns


@requires_ffmpeg
def test_changing_one_scene_redoes_only_that_scene(settings, project):
    approve(settings, project)
    run_to_end(settings, project.id, until="clips", fake=True, log=quiet)
    before = {p.name: p.stat().st_mtime_ns for d in ("audio", "images", "clips") for p in (project.dir / d).iterdir()}

    data = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    data["scenes"][4]["image_prompt"] = "a staircase made of coin stacks rising to the right"
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    run_to_end(settings, project.id, until="clips", fake=True, log=quiet)

    after = {p.name: p.stat().st_mtime_ns for d in ("audio", "images", "clips") for p in (project.dir / d).iterdir()}
    changed = sorted(name for name in before if before[name] != after[name])
    assert changed == ["scene_005.mp4", "scene_005.png"]


def klein_provider(responses, calls):
    return CloudflareFlux2Klein4B("acct", SecretStr("tok"), client=mock_client(responses, calls))


def image_ctx(settings, project, monkeypatch, responses, calls):
    approve(settings, project)
    settings.image_concurrency = 1  # deterministic order for the mocked responses
    provider = klein_provider(responses, calls)
    monkeypatch.setattr(images, "get_image", lambda name, s: provider)
    ctx = make_context(settings, project.id, log=quiet)
    return ctx


def test_image_stage_logs_every_scene_and_skips_cached(settings, project, monkeypatch):
    calls: list = []
    ctx = image_ctx(settings, project, monkeypatch, [ok() for _ in range(8)], calls)
    images.run(ctx)
    assert len(calls) == 8
    body = calls[0].content.decode()
    assert "flat mid-century editorial illustration" in body and "no text, no letters" in body
    assert "empty space above and below" not in body  # the hint is dropped for klein
    with Session(engine(settings)) as s:
        rows = s.exec(select(CostEvent).order_by(CostEvent.scene_index)).all()
    assert [r.scene_index for r in rows] == list(range(1, 9))
    assert all((r.project_id, r.units, r.estimated, r.outcome) == (project.id, 104.2, False, "ok") for r in rows)

    images.run(make_context(settings, project.id, log=quiet))  # second run: nothing to do
    assert len(calls) == 8


def test_daily_limit_pauses_the_run_and_resume_keeps_finished_images(settings, project, monkeypatch):
    calls: list = []
    ctx = image_ctx(settings, project, monkeypatch, [ok(), ok(), ok(), DAILY_LIMIT], calls)
    with pytest.raises(PipelinePaused, match="00:00 UTC"):
        images.run(ctx)
    assert len(calls) == 4  # stopped at the limit: scenes 5-8 were never requested
    assert [project.image(i).exists() for i in (1, 2, 3, 4)] == [True, True, True, False]

    # Next UTC day: only the five missing scenes are requested.
    calls2: list = []
    provider = klein_provider([ok() for _ in range(5)], calls2)
    monkeypatch.setattr(images, "get_image", lambda name, s: provider)
    images.run(make_context(settings, project.id, log=quiet))
    assert len(calls2) == 5
    assert all(project.image(i).exists() for i in range(1, 9))


def test_image_stage_refuses_unapproved_script_directly(settings, project, monkeypatch):
    calls: list = []
    provider = klein_provider([ok()], calls)
    monkeypatch.setattr(images, "get_image", lambda name, s: provider)
    with pytest.raises(NotApproved):
        images.run(make_context(settings, project.id, log=quiet))
    assert calls == []  # the money rule: nothing is requested for an unapproved script


def test_cli_new_lint_approve_run_gate(home, monkeypatch, owner_at_terminal):
    runner = CliRunner()
    monkeypatch.setenv("VF_ENCODER", "libx264")
    r = runner.invoke(app, ["new", "money-stories", "Why small savings grow"])
    assert r.exit_code == 0
    project_id = r.stdout.strip()
    pdir = home / "data" / "projects" / project_id
    (pdir / "script.json").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")

    assert runner.invoke(app, ["new", "cooking", "x"]).exit_code == 1
    r = runner.invoke(app, ["lint", project_id])
    assert r.exit_code == 0 and "8 scenes" in r.stdout
    r = runner.invoke(app, ["run", project_id, "--fake", "--until", "voice"])
    assert r.exit_code == 3  # not approved
    assert runner.invoke(app, ["approve", project_id]).exit_code == 0
    r = runner.invoke(app, ["run", project_id, "--fake", "--until", "voice"])
    assert r.exit_code == 0 and "done" in r.stdout
    assert (pdir / "narration.wav").exists()
    r = runner.invoke(app, ["cost", project_id])
    assert r.exit_code == 0 and "no provider calls recorded" in r.stdout
