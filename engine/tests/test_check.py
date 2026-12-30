"""`vf check`: the owner marks sources as checked, one id at a time."""

import json

import pytest
from typer.testing import CliRunner

from tests.helpers import FIXTURE
from vidforge.approval import UnknownSources, mark_checked, unchecked_sources
from vidforge.cli import app
from vidforge.project import get_project
from vidforge.script import load_script


def with_sources(home, runner):
    pid = runner.invoke(app, ["new", "money-stories", "Check test"]).stdout.strip()
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["sources"] = [
        {"id": f"c{i}", "claim": f"claim {i}", "url": f"https://example.com/{i}", "checked": False}
        for i in (1, 2, 3)
    ]
    data["scenes"][0]["claims"] = ["c1", "c2", "c3"]
    (home / "data" / "projects" / pid / "script.json").write_text(json.dumps(data), encoding="utf-8")
    return pid


def checked(home, pid):
    return {s.id: s.checked for s in load_script(home / "data" / "projects" / pid).sources}


def test_marks_only_the_listed_ids(home, owner_at_terminal):
    runner = CliRunner()
    pid = with_sources(home, runner)
    r = runner.invoke(app, ["check", pid, "c1", "c3"])
    assert r.exit_code == 0, r.output
    assert "checked: c1, c3" in r.stdout and "1 still unchecked" in r.stdout
    assert checked(home, pid) == {"c1": True, "c2": False, "c3": True}

    r = runner.invoke(app, ["check", pid, "c3", "c2"])
    assert "checked: c2" in r.stdout and "already checked: c3" in r.stdout
    assert "all sources are checked" in r.stdout


def test_list_shows_what_is_left(home, owner_at_terminal):
    runner = CliRunner()
    pid = with_sources(home, runner)
    runner.invoke(app, ["check", pid, "c2"])
    r = runner.invoke(app, ["check", pid, "--list"])
    assert r.exit_code == 0
    assert "c1: claim 1" in r.stdout and "https://example.com/3" in r.stdout
    assert "c2:" not in r.stdout and "2 unchecked" in r.stdout
    assert runner.invoke(app, ["check", pid]).stdout == r.stdout  # no ids also lists


def test_unknown_id_changes_nothing(home, owner_at_terminal):
    runner = CliRunner()
    pid = with_sources(home, runner)
    r = runner.invoke(app, ["check", pid, "c1", "c9"])
    assert r.exit_code == 1 and "c9" in r.output and "Nothing was changed" in r.output
    assert checked(home, pid) == {"c1": False, "c2": False, "c3": False}


def test_marking_refuses_without_an_interactive_terminal(home):
    runner = CliRunner()  # CliRunner, like an agent's shell, has no terminal attached
    pid = with_sources(home, runner)
    r = runner.invoke(app, ["check", pid, "c1"])
    assert r.exit_code == 1 and "interactive terminal" in r.output
    assert checked(home, pid) == {"c1": False, "c2": False, "c3": False}
    assert runner.invoke(app, ["check", pid, "--list"]).exit_code == 0  # reading is fine


def test_checking_everything_lets_approval_through(home, owner_at_terminal):
    runner = CliRunner()
    pid = with_sources(home, runner)
    assert runner.invoke(app, ["approve", pid]).exit_code == 1
    runner.invoke(app, ["check", pid, "c1", "c2", "c3"])
    assert runner.invoke(app, ["approve", pid]).exit_code == 0


def test_library_function(home, settings):
    runner = CliRunner()
    pid = with_sources(home, runner)
    project = get_project(settings, pid)
    assert mark_checked(project, ["c2", "c2"]) == (["c2"], [])
    assert [s.id for s in unchecked_sources(project)] == ["c1", "c3"]
    with pytest.raises(UnknownSources):
        mark_checked(project, ["nope"])
