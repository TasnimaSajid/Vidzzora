"""What a finished video needs to be posted: scene times, music credit, captions file, thumbnail words."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageChops
from pydantic import SecretStr

from tests.helpers import make_project, quiet
from vidforge.api import create_app
from vidforge.pipeline.runner import make_context
from vidforge.render.captions import Cue, render_srt
from vidforge.timeline import build_timeline, save_timeline

HEAD = {"X-VF-Token": "test-token-123"}


def script() -> dict:
    lines = ["You repeat things every single day.", "This is a loop. It does one job.", "So a loop is a patient worker."]
    return {
        "schema_version": 1, "brand": "a-preset-with-no-yaml", "topic": "How a loop works", "target_minutes": 0.5,
        "structure": "how-it-works", "aspect": "landscape",
        "scenes": [{"index": i, "section": "body", "narration": n, "image_prompt": "a figure", "motion": "zoom_in"}
                   for i, n in enumerate(lines, start=1)],
        "youtube": {"title_options": ["How a loop works"], "description": "Loops.", "tags": [],
                    "thumbnail_concept": "a figure", "thumbnail_text": None},
    }


@pytest.fixture
def made(settings):
    settings.api_token = SecretStr("test-token-123")
    client = TestClient(create_app(settings, fake=True, start_worker=False))
    pid = client.post("/api/v1/projects", json={"brand": "a-preset-with-no-yaml", "topic": "t"}, headers=HEAD).json()["id"]
    assert client.put(f"/api/v1/projects/{pid}/script", json={"script": script()}, headers=HEAD).status_code == 200
    return client, f"/api/v1/projects/{pid}", next(settings.data_dir.rglob(pid))


def test_nothing_before_the_video_is_made(made):
    client, base, _ = made
    assert client.get(f"{base}/publish-info", headers=HEAD).status_code == 409
    assert client.get(f"{base}/files/captions", headers=HEAD).status_code == 409
    assert client.get(f"{base}/publish-info").status_code == 401


def test_scene_times_and_captions(made):
    client, base, folder = made
    save_timeline(folder, build_timeline([12.0, 11.0, 13.0]))
    info = client.get(f"{base}/publish-info", headers=HEAD).json()
    assert [s["index"] for s in info["scenes"]] == [1, 2, 3]
    assert info["scenes"][0]["start_s"] == 0 and 12 < info["scenes"][1]["start_s"] < 13
    assert info["duration_s"] > 36
    srt = client.get(f"{base}/files/captions", headers=HEAD).text
    assert srt.startswith("1\n00:00:00,000 --> ") and "This is a loop." in srt
    save_timeline(folder, build_timeline([12.0]))
    assert client.get(f"{base}/files/captions", headers=HEAD).status_code == 409


def test_new_thumbnail_words_keep_the_pictures(made):
    client, base, folder = made
    pictures = folder / "upload" / "pictures"
    pictures.mkdir(parents=True)
    for n in (1, 2, 3):
        Image.new("RGB", (1280, 720), (90, 120, 40 * n)).save(pictures / f"thumbnail_{n}_base.png")
    before = [(pictures / f"thumbnail_{n}_base.png").read_bytes() for n in (1, 2, 3)]
    assert client.post(f"{base}/thumbnail-text", json={"text": "FIRST WORDS"}, headers=HEAD).json() == {"thumbnails": 3}
    first = (folder / "upload" / "thumbnail_1.png").read_bytes()
    client.post(f"{base}/thumbnail-text", json={"text": "OTHER WORDS"}, headers=HEAD)
    assert (folder / "upload" / "thumbnail_1.png").read_bytes() != first
    assert before == [(pictures / f"thumbnail_{n}_base.png").read_bytes() for n in (1, 2, 3)]
    assert client.post(f"{base}/thumbnail-text", json={"text": " "}, headers=HEAD).status_code == 422


def test_the_owners_own_picture_becomes_a_thumbnail_and_can_be_taken_back(made):
    import io

    client, base, folder = made
    pictures = folder / "upload" / "pictures"
    pictures.mkdir(parents=True)
    for n in (1, 2, 3):
        Image.new("RGB", (1280, 720), (90, 120, 40 * n)).save(pictures / f"thumbnail_{n}_base.png")
    client.post(f"{base}/thumbnail-text", json={"text": "WORDS"}, headers=HEAD)
    made_2 = (folder / "upload" / "thumbnail_2.png").read_bytes()

    photo = io.BytesIO()
    Image.new("RGB", (900, 1600), (200, 30, 30)).save(photo, "JPEG")  # an upright phone photo
    url = f"{base}/thumbnail-picture/2"
    assert client.put(url, params={"text": "WORDS"}, content=photo.getvalue(), headers=HEAD).json() == {"thumbnail": 2, "own": True}
    assert client.get(f"{base}/thumbnail-pictures", headers=HEAD).json() == {"own": [2]}
    with Image.open(folder / "upload" / "thumbnail_2.png") as img:
        assert img.size == (1280, 720)
        r, g, b = img.convert("RGB").getpixel((1200, 40))  # a corner the words do not reach
        assert r > 150 and g < 80 and b < 80
    # New words keep the owner's picture, and the made picture is still there underneath.
    client.post(f"{base}/thumbnail-text", json={"text": "OTHER"}, headers=HEAD)
    with Image.open(folder / "upload" / "thumbnail_2.png") as img:
        assert img.convert("RGB").getpixel((1200, 40))[0] > 150
    assert (pictures / "thumbnail_2_base.png").exists()

    assert client.put(url, params={"text": "WORDS"}, content=b"not a picture", headers=HEAD).status_code == 422
    assert client.put(f"{base}/thumbnail-picture/4", params={"text": "WORDS"}, content=photo.getvalue(), headers=HEAD).status_code == 404
    assert client.put(url, params={"text": "WORDS"}, content=photo.getvalue()).status_code == 401

    assert client.delete(url, params={"text": "WORDS"}, headers=HEAD).json()["removed"] is True
    assert client.get(f"{base}/thumbnail-pictures", headers=HEAD).json() == {"own": []}
    assert (folder / "upload" / "thumbnail_2.png").read_bytes() == made_2


def test_srt_times():
    assert render_srt([Cue(0, 1.5, "Hi"), Cue(3661.25, 3662, "Bye")]) == (
        "1\n00:00:00,000 --> 00:00:01,500\nHi\n\n2\n01:01:01,250 --> 01:01:02,000\nBye\n")


def test_code_video_thumbnails_differ_and_hold_no_words(settings):
    """Every scene fell back to the same title card, so all three options once showed the title twice."""
    from vidforge.pipeline.package import change_text
    from vidforge.pipeline.slides import draw_thumbnail_bases
    from vidforge.render import slides as sl
    from vidforge.render import thumbnail as th

    data = script()
    data["brand"] = "code-explainers"
    ctx = make_context(settings, make_project(settings, data, approved=False).id, log=quiet)
    pictures = ctx.project.dir / "upload" / "pictures"
    assert draw_thumbnail_bases(ctx, pictures, 3, th.SIZE) == 3
    assert draw_thumbnail_bases(ctx, pictures, 3, th.SIZE) == 0
    bases = [Image.open(pictures / f"thumbnail_{n}_base.png") for n in (1, 2, 3)]
    assert len({b.tobytes() for b in bases}) == 3
    # The side the words go on is the plain background: only soft light, nothing drawn.
    plain = sl.background(th.SIZE)
    left = (0, 0, 798, 720)
    for base in bases:
        assert max(hi for _, hi in ImageChops.difference(base.crop(left), plain.crop(left)).getextrema()) < 90

    # A video from before gets the new pictures when its words change.
    Image.new("RGB", th.SIZE, (200, 0, 0)).save(pictures / "thumbnail_1_base.png")
    ctx.cache.mark(pictures / "thumbnail_1_base.png", "the slide it was drawn from")
    (pictures / "thumbnail_2_base.png").unlink()
    assert change_text(ctx, "HIDDEN TRICKS") == 3
    assert Image.open(pictures / "thumbnail_1_base.png").tobytes() == bases[0].tobytes()
