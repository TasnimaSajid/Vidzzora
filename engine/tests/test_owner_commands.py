"""`vf approve` and `vf accept-images` are the owner's acts: like `vf check`, they refuse
to run without an interactive terminal, so scripts and agents cannot run them."""

import json

import pytest
from typer.testing import CliRunner

from tests.helpers import FIXTURE, quiet
from vidforge import state
from vidforge.cli import app
from vidforge.pipeline.review import ReviewNeeded
from vidforge.pipeline.runner import run_pipeline
from vidforge.script import load_script


def new_project(home, runner):
    pid = runner.invoke(app, ["new", "money-stories", "Owner commands"]).stdout.strip()
    (home / "data" / "projects" / pid / "script.json").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    return pid


def test_approve_refuses_without_an_interactive_terminal(home):
    runner = CliRunner()  # like an agent's shell or a script: no terminal attached
    pid = new_project(home, runner)
    r = runner.invoke(app, ["approve", pid])
    assert r.exit_code == 1 and "interactive terminal" in r.output
    assert load_script(home / "data" / "projects" / pid).approval.approved is False


def test_approve_works_for_the_owner_at_a_terminal(home, owner_at_terminal):
    runner = CliRunner()
    pid = new_project(home, runner)
    r = runner.invoke(app, ["approve", pid])
    assert r.exit_code == 0 and "approved" in r.stdout
    assert load_script(home / "data" / "projects" / pid).approval.approved is True


def test_accept_images_refuses_without_an_interactive_terminal(home, settings, monkeypatch):
    runner = CliRunner()
    pid = new_project(home, runner)
    from vidforge import cli

    monkeypatch.setattr(cli, "_is_interactive", lambda: True)
    assert runner.invoke(app, ["approve", pid]).exit_code == 0
    with pytest.raises(ReviewNeeded):
        run_pipeline(settings, pid, until="review", fake=True, log=quiet)

    monkeypatch.setattr(cli, "_is_interactive", lambda: False)
    r = runner.invoke(app, ["accept-images", pid])
    assert r.exit_code == 1 and "interactive terminal" in r.output
    assert state.images_accepted_key(settings, pid) is None

    monkeypatch.setattr(cli, "_is_interactive", lambda: True)
    r = runner.invoke(app, ["accept-images", pid])
    assert r.exit_code == 0 and "accepted 8 images" in r.stdout
    assert state.images_accepted_key(settings, pid) is not None


def test_terminal_check_comes_before_any_other_work(home):
    """Refused even for a project that does not exist: nothing is read or written first."""
    runner = CliRunner()
    for command in ("approve", "accept-images"):
        r = runner.invoke(app, [command, "no-such-project"])
        assert r.exit_code == 1 and "interactive terminal" in r.output
