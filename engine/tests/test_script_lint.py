import json
import shutil
from pathlib import Path

import pytest
from pydantic import ValidationError

from vidforge.approval import ApprovalRefused, approve
from vidforge.brands import compose_image_prompt, list_brands, load_brand
from vidforge.lint import lint_script
from vidforge.project import get_project, new_project
from vidforge.script import Script, load_script

FIXTURE = Path(__file__).parent / "fixtures" / "sample_8_scenes" / "script.json"


def sample() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def with_prompt(prompt: str, scene: int = 0) -> Script:
    data = sample()
    data["scenes"][scene]["image_prompt"] = prompt
    return Script.model_validate(data)


def rules(script: Script) -> list[str]:
    return [i.rule for i in lint_script(script)]


def test_sample_script_is_valid_and_lint_clean():
    script = Script.model_validate(sample())
    assert len(script.scenes) == 8
    assert 135 <= script.word_count <= 165  # about one minute at 150 words per minute
    assert all(12 <= len(s.narration.split()) <= 30 for s in script.scenes)
    assert lint_script(script) == []


def test_schema_rejects_bad_scripts():
    data = sample()
    data["scenes"][2]["index"] = 9
    with pytest.raises(ValidationError, match="1, 2, 3"):
        Script.model_validate(data)

    data = sample()
    data["scenes"][0]["motion"] = "spin"
    with pytest.raises(ValidationError):
        Script.model_validate(data)

    data = sample()
    data["scenes"][0]["claims"] = ["c9"]
    with pytest.raises(ValidationError, match="unknown source"):
        Script.model_validate(data)

    data = sample()
    data["surprise"] = True
    with pytest.raises(ValidationError):
        Script.model_validate(data)


@pytest.mark.parametrize(
    "prompt",
    [
        "a man holding an oversized winning cheque, confetti falling",
        "a shop with a sign above the door",
        "a woman looking at a laptop screen",
        "a scribe writing on a papyrus scroll",
        "a blank card on a table",  # blank but not unmarked
    ],
)
def test_paper_signs_and_screens_must_be_blank_and_unmarked(prompt):
    issues = lint_script(with_prompt(prompt))
    assert [i.rule for i in issues] == ["blank-objects"]
    assert issues[0].scene == 1 and "blank" in issues[0].message


@pytest.mark.parametrize(
    "prompt",
    [
        "a man holding an oversized blank, unmarked rectangular card, confetti falling",
        "a shop with a blank unmarked sign above the door",
        "a woman looking at a blank, unmarked laptop screen",
        "a tall stack of blank, unmarked gold coins next to a cracked piggy bank",
        "workers hauling a stone block up a ramp beside a half-built pyramid",
    ],
)
def test_blank_or_object_free_prompts_pass(prompt):
    assert lint_script(with_prompt(prompt)) == []


def test_prompts_must_not_ask_for_text():
    assert "no-text" in rules(with_prompt('a blank unmarked banner that says "WINNER"'))
    assert "no-text" in rules(with_prompt("a coffee cup with a company logo"))


def test_same_motion_three_times_in_a_row():
    data = sample()
    for i in (0, 1, 2):
        data["scenes"][i]["motion"] = "zoom_in"
    issues = lint_script(Script.model_validate(data))
    assert [(i.rule, i.scene) for i in issues] == [("motion", 3)]


def test_brands_load_and_compose(settings):
    assert {"ancient-history", "money-stories", "stickman-stories", "studio-default"} <= set(list_brands(settings))
    money = load_brand(settings, "money-stories")
    history = load_brand(settings, "ancient-history")
    assert money.voice.voice_id == "am_michael" and history.voice.speed == 0.95
    assert money.image.provider is None  # falls through to the configured default

    prompt = compose_image_prompt(money, "a jar of coins")
    assert prompt.startswith("flat mid-century editorial illustration")
    assert ", a jar of coins, no text, no letters" in prompt
    assert "empty space" not in prompt  # no hint for klein
    hinted = compose_image_prompt(money, "a jar of coins", "wide composition")
    assert ", a jar of coins, wide composition, no text" in hinted
    with pytest.raises(FileNotFoundError, match="Known brands"):
        load_brand(settings, "cooking")


def make_project(settings, mutate=None):
    project = new_project(settings, "money-stories", "Why small savings grow")
    data = sample()
    if mutate:
        mutate(data)
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    return project


def test_new_project_ids_are_unique(settings):
    a = new_project(settings, "money-stories", "Why small savings grow!")
    b = new_project(settings, "money-stories", "Why small savings grow!")
    assert a.id.endswith("-why-small-savings-grow") and b.id == a.id + "-2"
    assert get_project(settings, a.id).meta["owner_id"] == "local"
    with pytest.raises(FileNotFoundError):
        get_project(settings, "nope")


def test_approve_records_approval(settings):
    project = make_project(settings)
    assert load_script(project.dir).approval.approved is False
    approve(settings, project)
    script = load_script(project.dir)
    assert script.approval.approved and script.approval.approved_at is not None


def test_approve_refuses_unchecked_sources_and_lint_failures(settings):
    def add_unchecked(data):
        data["sources"] = [{"id": "c1", "claim": "x", "url": "https://example.com", "checked": False}]
        data["scenes"][0]["claims"] = ["c1"]
        data["scenes"][1]["image_prompt"] = "a newspaper on a table"

    project = make_project(settings, add_unchecked)
    with pytest.raises(ApprovalRefused) as ei:
        approve(settings, project)
    assert any("c1" in r for r in ei.value.reasons)
    assert any("blank-objects" in r for r in ei.value.reasons)
    assert load_script(project.dir).approval.approved is False
