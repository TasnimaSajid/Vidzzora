"""Each web app user has their own daily picture limit, although all share one image account."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from tests.helpers import FIXTURE, make_project, quiet
from vidforge.api import create_app
from vidforge.config import load_settings
from vidforge.db import engine, record_cost
from vidforge.ledger import generate_image_logged
from vidforge.models import FAILED, CostEvent
from vidforge.pipeline import PipelinePaused, images
from vidforge.pipeline.runner import make_context
from vidforge.project import PROJECT_FILE, ImageUser, get_project
from vidforge.providers.base import ImageResult, UserLimitReached
from vidforge.providers.image.fake import FakeImage
from vidforge.quota import images_made_today, neurons_used_today
from vidforge.regen import regen_image
from vidforge.script import load_script, save_script


class Counting:
    """Draws like the fake provider, but is counted in the ledger like a real one."""

    name = "counting"
    price_per_image_usd = 0.0
    prompt_hint = ""

    def __init__(self):
        self.calls = 0

    def generate(self, prompt, width, height, seed, reference_image, out_path):
        self.calls += 1
        FakeImage().generate(prompt, width, height, seed, reference_image, out_path)
        return ImageResult(path=out_path, width=width, height=height, cost_usd=0.0, units=100, unit="neuron")


@pytest.fixture
def provider(monkeypatch):
    p = Counting()
    monkeypatch.setattr(images, "get_image", lambda _name, _settings: p)
    return p


def one(settings, provider, user, tmp_path, n=0):
    return generate_image_logged(
        settings, provider, user=user, prompt="a jar", width=64, height=36, out_path=tmp_path / f"{user.id}{n}.png"
    )


def owned_project(settings, user_id, limit):
    project = make_project(settings, approved=False)
    script = load_script(project.dir)
    script.approval.approved = True  # skips the lint that wants each video to differ from the last
    save_script(project.dir, script)
    meta = {**project.meta, "user": {"id": user_id, "daily_images": limit}}
    (project.dir / PROJECT_FILE).write_text(json.dumps(meta), encoding="utf-8")
    return project


def test_one_users_limit_does_not_touch_another(settings, provider, tmp_path):
    ana, ben = ImageUser("ana", 2), ImageUser("ben", 2)
    one(settings, provider, ana, tmp_path, 1)
    one(settings, provider, ana, tmp_path, 2)
    with pytest.raises(UserLimitReached, match="your 2 pictures"):
        one(settings, provider, ana, tmp_path, 3)
    assert provider.calls == 2  # the provider was not asked for the third
    one(settings, provider, ben, tmp_path, 1)
    assert (images_made_today(settings, "ana"), images_made_today(settings, "ben")) == (2, 1)
    assert neurons_used_today(settings) == 300  # the shared account still sees everyone


def test_yesterdays_and_failed_pictures_do_not_count(settings, provider, tmp_path):
    record_cost(settings, provider="counting", cost_usd=0, user_id="ana", outcome=FAILED)
    with Session(engine(settings)) as s:
        s.add(CostEvent(user_id="ana", provider="counting", cost_usd=0,
                        created_at=datetime.now(timezone.utc) - timedelta(days=1)))
        s.commit()
    assert images_made_today(settings, "ana") == 0
    one(settings, provider, ImageUser("ana", 1), tmp_path)


def test_no_limit(settings, provider, tmp_path):
    for n in range(3):
        one(settings, provider, ImageUser("boss", None), tmp_path, n)
    assert images_made_today(settings, "boss") == 3


def test_side_by_side_requests_cannot_pass_the_limit(settings, provider, tmp_path):
    def attempt(n):
        try:
            one(settings, provider, ImageUser("ana", 3), tmp_path, n)
        except UserLimitReached:
            return False
        return True

    with ThreadPoolExecutor(8) as pool:
        assert sum(pool.map(attempt, range(16))) == 3
    assert provider.calls == 3


def test_a_render_pauses_at_the_limit_and_keeps_its_pictures(settings, provider):
    project = owned_project(settings, "ana", 3)
    with pytest.raises(PipelinePaused, match="your 3 pictures"):
        images.run(make_context(settings, project.id, log=quiet))
    assert sum(project.image(i).exists() for i in range(1, 9)) == 3

    # Another user's render is not held up, and a raised limit finishes only the missing five.
    images.run(make_context(settings, owned_project(settings, "ben", 8).id, log=quiet))
    meta = {**project.meta, "user": {"id": "ana", "daily_images": 8}}
    (project.dir / PROJECT_FILE).write_text(json.dumps(meta), encoding="utf-8")
    images.run(make_context(settings, project.id, log=quiet))
    assert provider.calls == 3 + 8 + 5


def test_making_a_picture_again_counts_too(settings, provider):
    project = owned_project(settings, "ana", 8)
    images.run(make_context(settings, project.id, log=quiet))
    before = project.image(1).read_bytes()
    with pytest.raises(PipelinePaused, match="your 8 pictures"):
        regen_image(settings, project.id, 1, log=quiet)
    assert project.image(1).read_bytes() == before


def test_the_app_sends_the_user_with_the_script(home, monkeypatch):
    monkeypatch.setenv("VF_API_TOKEN", "t")
    settings = load_settings(home)
    client = TestClient(create_app(settings, fake=True, start_worker=False), headers={"X-VF-Token": "t"})
    pid = client.post("/api/v1/projects", json={"brand": "money-stories", "topic": "x"}).json()["id"]
    script = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def put(**extra):
        return client.put(f"/api/v1/projects/{pid}/script", json={"script": script, **extra}).status_code

    assert put(user={"id": "ana", "daily_images": 40}) == 200
    assert get_project(settings, pid).user == ImageUser("ana", 40)
    assert put(user={"id": "ana", "daily_images": "many"}) == 422
    assert put(user={"id": "ana", "daily_images": None}) == 200
    assert get_project(settings, pid).user == ImageUser("ana", None)
    assert put() == 200
    assert get_project(settings, pid).user is None
