"""Pictures of a user who connected Cloudflare are made on their account, not the shared one."""

import base64
import io
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from tests.helpers import make_project, quiet
from vidforge import image_accounts
from vidforge.api import create_app
from vidforge.config import load_settings
from vidforge.pipeline import PipelineError, images
from vidforge.pipeline.runner import make_context
from vidforge.project import PROJECT_FILE
from vidforge.providers.image import _cloudflare
from vidforge.quota import images_made_today, neurons_used_today
from vidforge.regen import regen_image

OWN, SHARED = "a" * 32, "b" * 32


@pytest.fixture
def cloudflare(monkeypatch):
    """Cloudflare's API, remembering (account, token) of each picture."""
    calls = []
    buf = io.BytesIO()
    Image.new("RGB", (1024, 576), "teal").save(buf, "JPEG")
    answer = {"success": True, "errors": [], "result": {"image": base64.b64encode(buf.getvalue()).decode()}}

    def handler(request):
        calls.append((request.url.path.split("/")[4], request.headers["Authorization"].removeprefix("Bearer ")))
        return httpx.Response(200, json=answer)

    monkeypatch.setattr(_cloudflare, "default_client", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    yield calls
    image_accounts._accounts.clear()


@pytest.fixture
def shared(home, monkeypatch):
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", SHARED)
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "shared-token")
    monkeypatch.setenv("VF_API_TOKEN", "t")
    return load_settings(home)


def project_of(settings, **user):
    project = make_project(settings)
    (project.dir / PROJECT_FILE).write_text(json.dumps({**project.meta, "user": {"id": "ana", **user}}), encoding="utf-8")
    return project


def test_own_account_makes_the_pictures_and_has_no_shared_limit(shared, cloudflare):
    image_accounts.put("ana", OWN, "ana-token")
    project = project_of(shared, daily_images=1, own_account=True)
    images.run(make_context(shared, project.id, log=quiet))
    assert cloudflare == [(OWN, "ana-token")] * 8
    assert neurons_used_today(shared) == 0 and images_made_today(shared, "ana") == 0

    # A token renewed later is used for the next picture.
    image_accounts.put("ana", OWN, "ana-token-2")
    regen_image(shared, project.id, 1, log=quiet)
    assert cloudflare[-1] == (OWN, "ana-token-2")


def test_own_account_works_where_the_shared_pictures_are_keyless(home, cloudflare):
    settings = load_settings(home)
    assert settings.image_provider == "pollinations_flux"
    image_accounts.put("ana", OWN, "ana-token")
    images.run(make_context(settings, project_of(settings, own_account=True).id, log=quiet))
    assert set(cloudflare) == {(OWN, "ana-token")}


def test_a_missing_account_stops_the_render_and_never_uses_the_shared_one(shared, cloudflare):
    project = project_of(shared, own_account=True)
    ctx = make_context(shared, project.id, log=quiet)  # the review screen can still open it
    with pytest.raises(PipelineError, match="not connected any more"):
        images.run(ctx)
    assert cloudflare == []


def test_other_users_stay_on_the_shared_account(shared, cloudflare):
    image_accounts.put("ana", OWN, "ana-token")
    images.run(make_context(shared, project_of(shared, daily_images=80).id, log=quiet))
    assert set(cloudflare) == {(SHARED, "shared-token")}
    assert images_made_today(shared, "ana") == 8


def test_the_app_sends_and_removes_accounts_and_nothing_is_written_to_disk(shared, cloudflare):
    client = TestClient(create_app(shared, start_worker=False))
    url, body = "/api/v1/users/ana/image-account", {"account_id": OWN, "token": "ana-secret-token"}
    assert client.put(url, json=body).status_code == 401
    client.headers["X-VF-Token"] = "t"
    assert client.put(url, json={**body, "account_id": "../x"}).status_code == 422
    assert client.put(url, json=body).status_code == 204
    images.run(make_context(shared, project_of(shared, own_account=True).id, log=quiet))
    assert cloudflare[0] == (OWN, "ana-secret-token")
    assert not any(b"ana-secret-token" in f.read_bytes() for f in shared.data_dir.rglob("*") if f.is_file())
    assert client.delete(url).status_code == 204
    assert image_accounts._accounts == {}
