from __future__ import annotations

import os
import shutil

import pytest

from vidforge.config import load_settings

_SECRET_KEYS = ("MINIMAX_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN")


def _copy_brands(target):
    import yaml

    from vidforge.config import REPO_ROOT
    from vidforge.pacing import FALLBACK_WPM, save_measured_wpm

    target.mkdir(parents=True, exist_ok=True)
    for src in (REPO_ROOT / "brands").glob("*.yaml"):
        dest = target / src.name
        dest.write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
        speed = yaml.safe_load(dest.read_text(encoding="utf-8"))["voice"].get("speed", 1.0)
        save_measured_wpm(dest, speed, round(FALLBACK_WPM * speed, 1))


@pytest.fixture
def home(tmp_path):
    """An isolated VF_HOME with no .env and no inherited vidforge variables.

    load_settings() reads .env files straight into os.environ, so the whole environment is
    restored afterwards; otherwise one test's .env would leak into the next test."""
    saved = dict(os.environ)
    for key in [k for k in os.environ if k.startswith("VF_") or k in _SECRET_KEYS]:
        del os.environ[key]
    os.environ["VF_HOME"] = str(tmp_path)
    # The test fixtures are one-minute scripts; tests of the 8-minute floor set it themselves.
    os.environ["VF_MIN_SCRIPT_MINUTES"] = "0"
    _copy_brands(tmp_path / "brands")
    yield tmp_path
    os.environ.clear()
    os.environ.update(saved)


@pytest.fixture
def settings(home):
    return load_settings(home)


def pytest_collection_modifyitems(config, items):
    gates = (("live", "VF_LIVE_TESTS"), ("slow", "VF_SLOW_TESTS"))
    for marker, variable in gates:
        if os.environ.get(variable) == "1":
            continue
        skip = pytest.mark.skip(reason=f"{marker} test; set {variable}=1")
        for item in items:
            if marker in item.keywords:
                item.add_marker(skip)


@pytest.fixture
def owner_at_terminal(monkeypatch):
    """`vf check`, `vf approve` and `vf accept-images` refuse without an interactive terminal.
    CliRunner has none, so tests that play the owner patch the check."""
    from vidforge import cli

    monkeypatch.setattr(cli, "_is_interactive", lambda: True)


requires_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not on PATH")
