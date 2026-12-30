"""Measured words a minute, lint sized from it, and `vf respeed`."""

import json
from datetime import date

import pytest
import yaml
from typer.testing import CliRunner

from tests.conftest import requires_ffmpeg
from tests.helpers import FIXTURE, long_script, make_project, quiet, run_to_end
from vidforge.brands import Brand, VoiceProfile, load_brand
from vidforge.cli import app
from vidforge.config import REPO_ROOT
from vidforge.lint import errors, lint_script
from vidforge.pacing import FALLBACK_WPM, estimate_seconds, pace_for, save_measured_wpm
from vidforge.respeed import RespeedRefused, respeed
from vidforge.script import Script


def voice(**kw):
    return VoiceProfile(voice_id="am_michael", **kw)


def test_pace_prefers_the_measured_rate_then_scales_then_falls_back():
    v = voice(speed=1.0, measured_wpm={"1.00": 190.0, "0.95": 181.0})
    assert pace_for(v) == pace_for(v, 1.0) and pace_for(v).measured and pace_for(v).wpm == 190
    assert pace_for(v, 0.95).wpm == 181
    scaled = pace_for(v, 1.1)
    assert not scaled.measured and scaled.wpm == pytest.approx(209)  # nearest (1.00) scaled
    assert pace_for(voice(speed=1.0)).wpm == FALLBACK_WPM and not pace_for(voice()).measured


def test_estimate_includes_scene_pauses():
    script = Script.model_validate(json.loads(FIXTURE.read_text(encoding="utf-8")))
    assert estimate_seconds(script, 150) == pytest.approx(script.word_count / 150 * 60 + 0.35 * 8)


def test_save_keeps_the_rest_of_the_brand_file(tmp_path):
    path = tmp_path / "money-stories.yaml"
    original = (REPO_ROOT / "brands" / "money-stories.yaml").read_text(encoding="utf-8")
    path.write_text(original, encoding="utf-8")
    save_measured_wpm(path, 1.0, 188.4, today=date(2026, 10, 20))
    save_measured_wpm(path, 0.9, 170.2, today=date(2026, 10, 20))
    save_measured_wpm(path, 1.0, 190.0, today=date(2026, 10, 20))  # re-measure replaces
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert data["voice"]["measured_wpm"] == {"0.90": 170.2, "1.00": 190.0}
    assert data["voice"]["speed"] == 1.0 and data["image"]["upscale"]["enabled"] is True
    text = path.read_text(encoding="utf-8")
    assert "# Real-ESRGAN pass" in text  # comments survive
    assert text.count("measured_wpm:") == 1
    Brand.model_validate(data)


def lint_with(data, wpm, speed=1.0):
    brand = Brand.model_validate({**yaml.safe_load((REPO_ROOT / "brands" / "money-stories.yaml").read_text(encoding="utf-8")),
                                  "voice": {"voice_id": "am_michael", "speed": speed, "measured_wpm": {"1.00": wpm}}})
    return lint_script(Script.model_validate(data), brand)


def test_lint_sizes_from_the_measured_rate_and_fails_under_eight_minutes():
    data = long_script(80)  # about 2,030 words
    data["target_minutes"] = 11
    assert not [i for i in errors(lint_with(data, 190)) if i.rule == "length"]  # ~10.6 min
    slow = [i.message for i in errors(lint_with(data, 300)) if i.rule == "length"]  # ~6.9 min
    assert any("minimum is 8 minutes" in m for m in slow)

    short = json.loads(FIXTURE.read_text(encoding="utf-8"))  # the one-minute sample
    msgs = [i.message for i in errors(lint_with(short, 190)) if i.rule == "length"]
    assert any("minimum is 8 minutes" in m for m in msgs)


def test_floor_comes_from_settings_for_projects(settings, monkeypatch):
    from vidforge.approval import ApprovalRefused, approve

    project = make_project(settings, approved=False)
    settings.min_script_minutes = 8
    with pytest.raises(ApprovalRefused, match="minimum is 8 minutes"):
        approve(settings, project)


def test_lint_warns_when_the_voice_is_not_measured(settings):
    data = long_script(80)
    data["target_minutes"] = 13
    brand = load_brand(settings, "money-stories").model_copy(deep=True)
    brand.voice.measured_wpm = {}
    issues = lint_script(Script.model_validate(data), brand)
    assert any("not been measured" in i.message for i in issues if i.severity == "warning")


@requires_ffmpeg
def test_respeed_revoices_and_rerenders_without_touching_images(settings):
    settings.encoder = "libx264"
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    project = make_project(settings, data)
    run_to_end(settings, project.id, fake=True, log=quiet)
    images_before = {p.name: p.stat().st_mtime_ns for p in (project.dir / "images").glob("*.png")}
    approved_before = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))["approval"]

    log = []
    r = respeed(settings, project.id, 0.8, fake=True, log=log.append)
    assert r.old_speed == 1.0 and r.new_speed == 0.8
    assert r.new_seconds == pytest.approx(r.old_seconds / 0.8, rel=0.02)  # fake voice scales exactly
    assert json.loads((project.dir / "project.json").read_text(encoding="utf-8"))["voice_speed"] == 0.8
    images_after = {p.name: p.stat().st_mtime_ns for p in (project.dir / "images").glob("*.png")}
    assert images_after == images_before
    assert json.loads((project.dir / "script.json").read_text(encoding="utf-8"))["approval"] == approved_before
    report = json.loads((project.dir / "qa_report.json").read_text(encoding="utf-8"))
    assert report["passed"], report
    assert not any("review" in line and "paused" in line for line in log)  # Gate 2 acceptance still holds

    # Back to the brand's speed clears the override.
    respeed(settings, project.id, 1.0, fake=True, log=quiet)
    assert "voice_speed" not in json.loads((project.dir / "project.json").read_text(encoding="utf-8"))


def test_respeed_refuses_when_images_would_be_generated(settings):
    project = make_project(settings)
    with pytest.raises(RespeedRefused, match=r"scene image\(s\) are missing"):
        respeed(settings, project.id, 0.9, fake=True, log=quiet)
    with pytest.raises(RespeedRefused, match="between"):
        respeed(settings, project.id, 3.0, fake=True, log=quiet)


def test_measure_from_a_voiced_project(home, settings):
    from vidforge.pipeline.runner import run_pipeline

    project = make_project(settings)
    run_pipeline(settings, project.id, until="voice", fake=True, log=quiet)
    r = CliRunner().invoke(app, ["measure-voice", "money-stories", "--from-project", project.id, "--no-save"])
    assert r.exit_code == 0, r.output
    assert "141 words" in r.stdout and "150 words a minute" in r.stdout  # the fake voice's rate


def test_measure_voice_cli_with_fake_voice(home, monkeypatch):
    brands = home / "brands"
    text = (REPO_ROOT / "brands" / "money-stories.yaml").read_text(encoding="utf-8")
    (brands / "money-stories.yaml").write_text(text.replace("provider: kokoro_local", "provider: fake_tts"), encoding="utf-8")
    r = CliRunner().invoke(app, ["measure-voice", "money-stories"])
    assert r.exit_code == 0, r.output
    assert "150 words a minute" in r.stdout and "saved" in r.stdout  # the fake voice speaks at 150
    saved = yaml.safe_load((brands / "money-stories.yaml").read_text(encoding="utf-8"))
    assert saved["voice"]["measured_wpm"] == {"1.00": 150.0}
