"""Deleting a project over the API removes its files and rows, and nothing else."""

import pytest
from fastapi.testclient import TestClient

from vidforge import state
from vidforge.api import RUNNING, create_app
from vidforge.config import load_settings


@pytest.fixture
def api(home, monkeypatch):
    monkeypatch.setenv("VF_API_TOKEN", "t")
    settings = load_settings(home)
    app = create_app(settings, fake=True, start_worker=False)
    return settings, app.state.jobs, TestClient(app, headers={"X-VF-Token": "t"})


def make(client, topic):
    return client.post("/api/v1/projects", json={"brand": "money-stories", "topic": topic}).json()["id"]


def test_delete_removes_one_project_only(api):
    settings, jobs, client = api
    gone, kept = make(client, "gone"), make(client, "kept")
    job = jobs.submit(gone)
    assert client.delete(f"/api/v1/projects/{gone}").status_code == 409  # still queued
    job.state = "done"
    (settings.projects_dir / gone / "final.mp4").write_bytes(b"x")
    assert client.delete(f"/api/v1/projects/{gone}").status_code == 204
    assert not (settings.projects_dir / gone).exists()
    assert [p.id for p in state.list_projects(settings)] == [kept]
    assert jobs.get(job.id) is None
    assert (settings.projects_dir / kept).is_dir()
    assert client.delete(f"/api/v1/projects/{gone}").status_code == 204  # asking again is fine


def test_delete_waits_for_a_picture_being_made(api):
    _settings, jobs, client = api
    pid = make(client, "busy")
    jobs._regens[(pid, 1)] = {"state": RUNNING, "error": None}
    assert client.delete(f"/api/v1/projects/{pid}").status_code == 409


def test_delete_cannot_leave_the_projects_folder(api):
    settings, _jobs, client = api
    outside = settings.projects_dir.parent / "keep.txt"
    make(client, "first")
    outside.write_text("x")
    for bad in ("..", "%2e%2e", "..%2f..", ".", "a%5c..%5c.."):
        assert client.delete(f"/api/v1/projects/{bad}").status_code in (404, 405)
    assert outside.exists() and settings.projects_dir.exists()


def test_delete_needs_the_token(api):
    *_rest, client = api
    assert client.delete("/api/v1/projects/x", headers={"X-VF-Token": "wrong"}).status_code == 401
