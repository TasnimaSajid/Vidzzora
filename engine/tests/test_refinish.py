"""A changed finish starts again from the picture the model returned, without a new request."""

from __future__ import annotations

import io
import json
from pathlib import Path

import httpx
from PIL import Image

from vidforge.approval import approve
from vidforge.pipeline import images
from vidforge.pipeline.runner import make_context
from vidforge.project import new_project
from vidforge.providers.image.pollinations import PollinationsFlux
from vidforge.render import finish

FIXTURE = Path(__file__).parent / "fixtures" / "sample_8_scenes" / "script.json"


class StubImage:
    """Writes a picture and the original next to it, and counts requests."""

    name = "fake_stub"
    price_per_image_usd = 0.0
    prompt_hint = ""
    max_concurrency = 1

    def __init__(self):
        self.calls = 0

    def generate(self, prompt, width, height, seed, reference_image, out_path):
        from vidforge.providers.base import ImageResult

        self.calls += 1
        out_path.parent.mkdir(parents=True, exist_ok=True)
        small = Image.new("RGB", (1000, 560), (40, 120, 60))
        small.save(out_path.with_name(f"{out_path.stem}_original.png"), "PNG")
        small.resize((width, height)).save(out_path, "PNG")
        return ImageResult(out_path, width, height, 0.0, None, original_width=1000, original_height=560)


def storybook_project(settings):
    project = new_project(settings, "storybook", "Refinish test")
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["brand"] = "storybook"
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    approve(settings, project)
    return project


def test_a_changed_finish_reuses_the_kept_original(settings, monkeypatch):
    stub = StubImage()
    monkeypatch.setattr(images, "get_image", lambda name, s: stub)
    project = storybook_project(settings)
    log = []
    ctx = make_context(settings, project.id, log=log.append)
    images.run(ctx)
    assert stub.calls == 8
    first = project.image(1).read_bytes()
    assert images.find_original(project.image(1)).name == "scene_001_original.png"

    # The recipe changes: every picture is made again, from the kept originals, for free.
    monkeypatch.setattr(finish, "FINISH_RECIPE", finish.FINISH_RECIPE + 1)
    ctx = make_context(settings, project.id, log=log.append)
    images.run(ctx)
    assert stub.calls == 8
    assert sum("finished again from the kept picture" in m for m in log) == 8
    assert project.image(1).read_bytes() == first  # same input, same finish: same picture

    # A changed prompt is a new picture: the original no longer fits and is not reused.
    script = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    script["scenes"][0]["image_prompt"] = "Close-up, a different picture altogether, noon."
    (project.dir / "script.json").write_text(json.dumps(script), encoding="utf-8")
    ctx = make_context(settings, project.id, log=log.append)
    images.run(ctx)
    assert stub.calls == 9


def test_pollinations_keeps_the_cleaned_original(tmp_path):
    picture = Image.new("RGB", (1024, 576), (200, 90, 40))
    buf = io.BytesIO()
    picture.save(buf, "JPEG")

    def handler(request):
        return httpx.Response(200, content=buf.getvalue(), headers={"content-type": "image/jpeg"})

    provider = PollinationsFlux(client=httpx.Client(transport=httpx.MockTransport(handler)), min_interval_s=0, sleep=lambda s: None)
    out = tmp_path / "images" / "scene_001.png"
    provider.generate("a red wall", 1920, 1080, 7, None, out)
    original = tmp_path / "images" / "scene_001_original.png"
    assert out.exists() and original.exists()
    with Image.open(original) as img:
        assert img.size[0] < 1024 and img.size[1] < 576  # the border and the watermark band are gone
    with Image.open(out) as img:
        assert img.size == (1920, 1080)
