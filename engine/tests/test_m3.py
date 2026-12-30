"""Milestone 3: full lint rules, Gate 2 (contact sheet and acceptance), regen-image, skills."""

import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from tests.helpers import FIXTURE, accept_images, long_script, make_project, quiet
from vidforge import state
from vidforge.approval import ApprovalRefused, approve
from vidforge.brands import load_brand
from vidforge.cli import app
from vidforge.config import REPO_ROOT
from vidforge.lint import ERROR, WARNING, errors, lint_project, lint_script
from vidforge.pipeline import NotApproved, images
from vidforge.pipeline.review import ReviewNeeded
from vidforge.pipeline.runner import make_context, run_pipeline
from vidforge.providers.image.fake import FakeImage
from vidforge.regen import RegenRefused, regen_image
from vidforge.script import Script, load_script


def sample() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def lint(data: dict, brand="money-stories", previous=None, settings=None) -> list:
    from vidforge.config import load_settings

    b = load_brand(settings or load_settings(REPO_ROOT), brand)
    issues = lint_script(Script.model_validate(data), b, previous or [], minimum_minutes=0)
    # The fixture is a one-minute sample, so the 12-to-15-minute advice always fires; drop it here.
    return [i for i in issues if not (i.rule == "length" and i.severity == WARNING and "default is" in i.message)]


def rules(issues, severity=ERROR):
    return sorted({i.rule for i in issues if i.severity == severity})


def not_length(issues):
    """Edited narration changes the word count; these tests are about other rules."""
    return [(i.rule, i.scene) for i in errors(issues) if i.rule != "length"]


# --- lint ------------------------------------------------------------------------------


def test_sample_is_clean_with_the_brand(settings):
    assert lint(sample(), settings=settings) == []


def test_length_within_ten_percent(settings):
    data = sample()
    data["target_minutes"] = 2  # 139 words is far under 300
    issues = lint(data, settings=settings)
    assert rules(issues) == ["length"] and "263 to 323 words" in issues[0].message  # allows for scene pauses
    data["target_minutes"] = 0.9  # 135 +/- 10% includes 139
    assert lint(data, settings=settings) == []


def test_scene_size(settings):
    data = sample()
    data["scenes"][2]["narration"] = "Too short to hold a picture."
    data["scenes"][3]["narration"] = " ".join(["word"] * 31)
    issues = lint(data, settings=settings)
    assert [(i.rule, i.scene) for i in issues if i.rule == "scene-size"] == [("scene-size", 3), ("scene-size", 4)]


@pytest.mark.parametrize(
    "prompt, rule",
    [
        ("a jar of coins, watercolor illustration", "prompt-style"),
        ("a jar of coins in the style of an old poster", "prompt-style"),
        ("a portrait of a famous banker", "real-people"),
        ('a blank unmarked banner that says "WINNER"', "no-text"),
        ("a man reading a newspaper", "blank-objects"),
    ],
)
def test_image_prompt_rules(settings, prompt, rule):
    data = sample()
    data["scenes"][0]["image_prompt"] = prompt
    assert rule in rules(lint(data, settings=settings))


def test_proper_names_only_warn(settings):
    data = sample()
    data["scenes"][0]["image_prompt"] = "workers resting at the foot of the Great Pyramid"
    issues = lint(data, settings=settings)
    assert errors(issues) == [] and rules(issues, WARNING) == ["real-people"]


def test_numbers_need_a_source(settings):
    data = sample()
    data["scenes"][0]["narration"] = "In 2002 a man won a jackpot worth more than three hundred million dollars, and lost it."
    issues = lint(data, settings=settings)
    assert not_length(issues) == [("sources", 1)]

    data["sources"] = [{"id": "c1", "claim": "2002 jackpot", "url": "https://example.com/a", "checked": False}]
    data["scenes"][0]["claims"] = ["c1"]
    issues = lint(data, settings=settings)
    assert not_length(issues) == []
    assert any("not yet checked" in i.message for i in issues if i.severity == WARNING)


def test_source_urls_and_unused_sources(settings):
    data = sample()
    data["sources"] = [
        {"id": "c1", "claim": "x", "url": "not a url", "checked": True},
        {"id": "c2", "claim": "y", "url": "https://example.com/b", "checked": True},
    ]
    data["scenes"][0]["claims"] = ["c1"]
    issues = lint(data, settings=settings)
    assert any("no usable URL" in i.message for i in errors(issues))
    assert any("c2 is not cited" in i.message for i in issues if i.severity == WARNING)


def test_structure_must_belong_to_the_brand_and_vary(settings):
    data = sample()
    data["structure"] = "a-day-in-the-life"  # a history structure
    assert "structure" in rules(lint(data, settings=settings))
    data["structure"] = "rise-and-fall"
    assert lint(data, settings=settings, previous=["three-lessons", "myth-versus-fact"]) == []
    issues = lint(data, settings=settings, previous=["three-lessons", "rise-and-fall"])
    assert rules(issues) == ["structure"]
    # Only the last two count.
    assert lint(data, settings=settings, previous=["three-lessons", "myth-versus-fact", "rise-and-fall"]) == []


def test_banned_phrases_and_advice(settings):
    data = sample()
    data["scenes"][0]["narration"] = "In today's video two friends start saving and one ends up with far more."
    data["scenes"][1]["narration"] = "So you should buy an index fund the moment you get paid each month."
    issues = lint(data, settings=settings)
    assert not_length(issues) == [("banned-phrase", 1), ("advice", 2)]


def test_advice_rule_is_per_brand(settings):
    data = sample()
    data["brand"] = "ancient-history"
    data["structure"] = "how-it-was-built"
    data["scenes"][1]["narration"] = "Merchants said you should buy grain in spring, when the granaries were full."
    assert "advice" not in rules(lint(data, brand="ancient-history", settings=settings))


def test_lint_project_reads_the_brands_earlier_videos(settings):
    first = make_project(settings)  # approved, mystery-then-explanation
    second = make_project(settings, sample(), approved=False)
    issues = lint_project(settings, second)
    assert rules(issues) == ["structure", "variety"]  # same structure, hook type and opening image
    with pytest.raises(ApprovalRefused, match="structure"):
        approve(settings, second)
    data = sample()
    data["structure"] = "three-lessons"
    data["hook_type"] = "modern-object"
    data["scenes"][0]["image_prompt"] = "a blank, unmarked smartphone face down on a cafe table beside a cooling cup of tea"
    (second.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    approve(settings, second)
    assert first.id != second.id


def test_cli_lint_shows_warnings_but_passes(home, owner_at_terminal):
    runner = CliRunner()
    pid = runner.invoke(app, ["new", "money-stories", "Lint warnings"]).stdout.strip()
    data = sample()
    data["sources"] = [{"id": "c1", "claim": "x", "url": "https://example.com/a", "checked": False}]
    data["scenes"][0]["claims"] = ["c1"]
    (home / "data" / "projects" / pid / "script.json").write_text(json.dumps(data), encoding="utf-8")
    r = runner.invoke(app, ["lint", pid])
    assert r.exit_code == 0 and "(warning)" in r.stdout and "warnings" in r.stdout
    r = runner.invoke(app, ["approve", pid])
    assert r.exit_code == 1 and "c1" in r.stdout  # unchecked source blocks approval


# --- Gate 2 ----------------------------------------------------------------------------


def test_run_stops_at_gate_2_until_images_are_accepted(settings):
    project = make_project(settings)
    with pytest.raises(ReviewNeeded, match="vf accept-images"):
        run_pipeline(settings, project.id, until="captions", fake=True, log=quiet)
    assert state.list_projects(settings)[0].status == "waiting_for_review"
    assert state.latest_stage_runs(settings, project.id)["review"].status == "paused"
    assert not (project.dir / "captions.ass").exists()

    page = (project.dir / "review.html").read_text(encoding="utf-8")
    assert page.count("<article") == 8 and 'src="images/scene_001.png"' in page
    assert "Waiting for review" in page and f"vf regen-image {project.id} 5" in page
    assert "Two friends start saving" in page

    accept_images(settings, project.id)
    run_pipeline(settings, project.id, until="captions", fake=True, log=quiet)
    assert (project.dir / "captions.ass").exists()
    assert "Images accepted" in (project.dir / "review.html").read_text(encoding="utf-8")


def test_accepting_needs_approval_and_all_images(home, owner_at_terminal):
    runner = CliRunner()
    pid = runner.invoke(app, ["new", "money-stories", "Gate test"]).stdout.strip()
    (home / "data" / "projects" / pid / "script.json").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    r = runner.invoke(app, ["accept-images", pid])
    assert r.exit_code == 1 and "not approved" in r.output
    assert runner.invoke(app, ["approve", pid]).exit_code == 0
    r = runner.invoke(app, ["accept-images", pid])
    assert r.exit_code == 1 and "without an image" in r.output
    r = runner.invoke(app, ["run", pid, "--fake", "--until", "assemble"])
    assert r.exit_code == 6 and "Gate 2" in r.output


# --- regen-image -----------------------------------------------------------------------


class Varying(FakeImage):
    """A fake whose output changes on every call, like a real model without a seed."""

    def __init__(self):
        self.calls = 0

    def generate(self, prompt, *a, **kw):
        self.calls += 1
        return super().generate(f"{prompt} #{self.calls}", *a, **kw)


def test_regen_redoes_only_that_scene_and_withdraws_acceptance(settings, monkeypatch):
    project = make_project(settings)
    provider = Varying()
    monkeypatch.setattr(images, "get_image", lambda name, s: provider)
    with pytest.raises(ReviewNeeded):
        run_pipeline(settings, project.id, fake=True, log=quiet)
    accept_images(settings, project.id)
    run_pipeline(settings, project.id, until="clips", fake=True, log=quiet)
    before = {p.name: p.stat().st_mtime_ns for d in ("audio", "images", "clips") for p in (project.dir / d).glob("*.*")}
    calls_before = provider.calls

    count = regen_image(settings, project.id, 5, fake=True, log=quiet)
    assert count == 1 and provider.calls == calls_before + 1
    assert len(list((project.dir / "images" / "history").glob("scene_005_*.png"))) == 1

    with pytest.raises(ReviewNeeded):  # the new image has not been accepted
        run_pipeline(settings, project.id, until="clips", fake=True, log=quiet)
    accept_images(settings, project.id)
    run_pipeline(settings, project.id, until="clips", fake=True, log=quiet)

    after = {p.name: p.stat().st_mtime_ns for d in ("audio", "images", "clips") for p in (project.dir / d).glob("*.*")}
    assert sorted(n for n in before if before[n] != after[n]) == ["scene_005.mp4", "scene_005.png"]
    assert state.regen_count(settings, project.id, 5) == 1
    assert "regenerated 1×" in (project.dir / "review.html").read_text(encoding="utf-8")


def test_regen_with_a_new_prompt_keeps_approval_and_checks_the_prompt(settings):
    project = make_project(settings)
    regen_image(settings, project.id, 2, prompt="a hand placing one blank, unmarked coin on a short stack",
                fake=True, log=quiet)
    script = load_script(project.dir)
    assert script.scenes[1].image_prompt == "a hand placing one blank, unmarked coin on a short stack"
    assert script.approval.approved

    with pytest.raises(RegenRefused, match="blank"):
        regen_image(settings, project.id, 2, prompt="a hand holding a cheque", fake=True, log=quiet)
    assert load_script(project.dir).scenes[1].image_prompt == "a hand placing one blank, unmarked coin on a short stack"
    with pytest.raises(RegenRefused, match="no scene 9"):
        regen_image(settings, project.id, 9, fake=True, log=quiet)


def test_regen_limit_and_force(settings):
    project = make_project(settings)
    for _ in range(3):
        regen_image(settings, project.id, 1, fake=True, log=quiet)
    with pytest.raises(RegenRefused, match="--force"):
        regen_image(settings, project.id, 1, fake=True, log=quiet)
    assert regen_image(settings, project.id, 1, fake=True, force=True, log=quiet) == 4


def test_regen_needs_an_approved_script(settings):
    project = make_project(settings, approved=False)
    with pytest.raises(NotApproved):
        regen_image(settings, project.id, 1, fake=True, log=quiet)


def test_regen_cli(home, owner_at_terminal):
    runner = CliRunner()
    pid = runner.invoke(app, ["new", "money-stories", "Regen CLI"]).stdout.strip()
    (home / "data" / "projects" / pid / "script.json").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    assert runner.invoke(app, ["regen-image", pid, "3", "--fake"]).exit_code == 3  # not approved
    runner.invoke(app, ["approve", pid])
    r = runner.invoke(app, ["regen-image", pid, "3", "--fake", "--prompt", "a small tree in a clay pot"])
    assert r.exit_code == 0 and "contact sheet updated" in r.stdout
