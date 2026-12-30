"""The web-app additions: 9:16 output, timeline marks, locally drawn cards, the keyless
image provider and the automation API."""

from __future__ import annotations

import io
import json

import httpx
import pytest
from PIL import Image
from pydantic import SecretStr

from vidforge.brands import CaptionProfile
from vidforge.config import load_settings
from vidforge.providers.base import ProviderError
from vidforge.providers.image.pollinations import PollinationsFlux
from vidforge.render import cards
from vidforge.render.captions import Mark, build_cues, render_ass
from vidforge.render.ffmpeg import zoompan_filter
from vidforge.script import Script
from vidforge.timeline import build_timeline

TOKEN = "test-token-123"
HEAD = {"X-VF-Token": TOKEN}


def script_dict(**over) -> dict:
    scenes = [
        {"index": 1, "section": "hook", "narration": "You repeat things every single day without thinking.",
         "image_prompt": "a figure brushing teeth", "motion": "zoom_in",
         "timeline": {"date": "1957", "label": "FORTRAN arrives"}},
        {"index": 2, "section": "body", "narration": "This is a loop. It does one job for every item.",
         "image_prompt": "code on a blank screen", "motion": "pan_right", "visual": "code",
         "visual_source": "for fruit in fruits:\n    print(fruit)  # once per item"},
        {"index": 3, "section": "payoff", "narration": "So a loop is just a patient worker that never gets bored.",
         "image_prompt": "a figure stacking boxes", "motion": "zoom_out", "visual": "diagram"},
    ]
    data = {
        "schema_version": 1, "brand": "a-preset-with-no-yaml", "topic": "How a loop works", "target_minutes": 0.5,
        "structure": "how-it-works", "aspect": "portrait", "scenes": scenes,
        "youtube": {"title_options": ["How a loop works"], "description": "Loops, quickly.", "tags": ["code"],
                    "thumbnail_concept": "a figure running in a circle"},
    }
    data.update(over)
    return data


def test_aspect_sets_the_video_size():
    assert Script.model_validate(script_dict()).video_size == (1080, 1920)
    assert Script.model_validate(script_dict(aspect="landscape")).video_size == (1920, 1080)
    assert "s=1080x1920" in zoompan_filter("zoom_in", 90, (1080, 1920))


def test_portrait_captions_are_short_and_carry_timeline_marks():
    size = (1080, 1920)
    timings = build_timeline([4.0])
    cues = build_cues(["Both put away the same small amount every month, and neither earns much."], timings, size)
    assert all(len(c.text) <= 20 for c in cues)
    ass = render_ass(cues, CaptionProfile(), size, [Mark(0.0, 4.0, "1957", "FORTRAN {arrives}")])
    assert "PlayResX: 1080" in ass and "PlayResY: 1920" in ass
    assert ass.count("\nDialogue: 0,") == len(cues)
    mark = next(line for line in ass.splitlines() if line.startswith("Dialogue: 1,"))
    assert ",Mark," in mark and "1957\\N" in mark and "FORTRAN (arrives)" in mark


def test_code_card_is_drawn_at_the_video_size(settings, tmp_path):
    out = tmp_path / "card.png"
    font = settings.resource_dir("fonts") / cards.MONO_FONT
    cards.render_code_card("```python\nfor x in items:\n\tprint(x)  # hi\n```", (1080, 1920), font, out)
    with Image.open(out) as img:
        assert img.size == (1080, 1920)
        assert len(img.getcolors(maxcolors=100_000)) > 5  # not a blank frame
    assert cards.clean_code("```\n\ta = 1\n```") == ["    a = 1"]
    kinds = {kind for kind, _ in cards.tokenize('for x in y: print("a")  # note')}
    assert {"keyword", "string", "comment", "call"} <= kinds


@pytest.mark.parametrize("url", ["http://example.com/a.png", "https://127.0.0.1/a.png", "https://localhost/a.png", "ftp://x/y"])
def test_cover_links_must_be_public_https(url):
    with pytest.raises(cards.CardError):
        cards.fetch_cover(url)


def _png(size=(640, 360)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, (200, 30, 30)).save(buf, "PNG")
    return buf.getvalue()


def test_pollinations_asks_for_the_right_shape_and_spaces_requests(tmp_path):
    seen, now, slept = [], [0.0], []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url)
        return httpx.Response(200, content=_png((720, 1280)), headers={"content-type": "image/png"})

    def sleep(s):
        slept.append(s)
        now[0] += s

    provider = PollinationsFlux(
        client=httpx.Client(transport=httpx.MockTransport(handler)), clock=lambda: now[0], sleep=sleep
    )
    res = provider.generate("a stick figure, no text", 1080, 1920, 7, None, tmp_path / "a.png")
    provider.generate("another", 1080, 1920, None, None, tmp_path / "b.png")
    assert (res.width, res.height) == (1080, 1920) and res.cost_usd == 0.0
    with Image.open(tmp_path / "a.png") as img:
        assert img.size == (1080, 1920)
    first = seen[0]
    assert first.host == "image.pollinations.ai" and "stick%20figure" in str(first)
    assert first.params["width"] == "720" and first.params["height"] == "1280" and first.params["seed"] == "7"
    assert "seed" not in seen[1].params
    assert slept == [pytest.approx(46.0)]  # no key: the second request waited out the free limit


def test_pollinations_with_a_key_spaces_requests_less_and_sends_it(tmp_path):
    seen, now, slept = [], [0.0], []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("authorization"))
        return httpx.Response(200, content=_png((1280, 720)), headers={"content-type": "image/png"})

    def sleep(s):
        slept.append(s)
        now[0] += s

    provider = PollinationsFlux(
        SecretStr("sk-test"), client=httpx.Client(transport=httpx.MockTransport(handler)),
        clock=lambda: now[0], sleep=sleep,
    )
    provider.generate("a", 1920, 1080, None, None, tmp_path / "a.png")
    provider.generate("b", 1920, 1080, None, None, tmp_path / "b.png")
    assert seen == ["Bearer sk-test", "Bearer sk-test"]
    assert slept == [pytest.approx(6.0)]


def test_pollinations_free_limit_is_retryable_with_the_wait_it_asks_for(tmp_path):
    now, slept = [0.0], []
    body = (
        '{"status":402,"success":false,"error":{"code":"FREE_LIMIT","message":"Free limit reached: '
        '1 image every 45 seconds per IP. Retry after 38s, or get unlimited images"}}'
    )

    def sleep(s):
        slept.append(s)
        now[0] += s

    provider = PollinationsFlux(
        client=httpx.Client(transport=httpx.MockTransport(lambda _r: httpx.Response(402, text=body))),
        clock=lambda: now[0], sleep=sleep,
    )
    with pytest.raises(ProviderError) as err:
        provider.generate("x", 1920, 1080, None, None, tmp_path / "a.png")
    assert err.value.retryable and err.value.retry_after == pytest.approx(40.0)
    # The next request is held until the service is ready again.
    with pytest.raises(ProviderError):
        provider.generate("x", 1920, 1080, None, None, tmp_path / "a.png")
    assert slept == [pytest.approx(40.0)]


def test_pollinations_other_402_fails_fast(tmp_path):
    provider = PollinationsFlux(
        client=httpx.Client(transport=httpx.MockTransport(lambda _r: httpx.Response(402, text="pay up"))),
        min_interval_s=0,
    )
    with pytest.raises(ProviderError) as err:
        provider.generate("x", 1920, 1080, None, None, tmp_path / "a.png")
    assert not err.value.retryable


def test_pollinations_errors_are_retryable(tmp_path):
    def busy(_request):
        return httpx.Response(429, text="slow down")

    provider = PollinationsFlux(client=httpx.Client(transport=httpx.MockTransport(busy)), min_interval_s=0)
    with pytest.raises(ProviderError) as err:
        provider.generate("x", 1920, 1080, None, None, tmp_path / "a.png")
    assert err.value.retryable

    def html(_request):
        return httpx.Response(200, text="<html>error</html>")

    provider = PollinationsFlux(client=httpx.Client(transport=httpx.MockTransport(html)), min_interval_s=0)
    with pytest.raises(ProviderError):
        provider.generate("x", 1920, 1080, None, None, tmp_path / "a.png")


def test_image_provider_default_needs_no_key(home, monkeypatch):
    assert load_settings(home).image_provider == "pollinations_flux"
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acc")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "tok")
    assert load_settings(home).image_provider == "cloudflare_flux2_klein4b"
    monkeypatch.setenv("VF_IMAGE_PROVIDER", "pollinations_flux")
    assert load_settings(home).image_provider == "pollinations_flux"


# ----- the automation API -----

@pytest.fixture
def api(home, monkeypatch):
    from fastapi.testclient import TestClient

    from vidforge.api import create_app

    monkeypatch.setenv("VF_API_TOKEN", TOKEN)
    monkeypatch.setenv("VF_ENCODER", "libx264")
    app = create_app(load_settings(home), fake=True, start_worker=False)
    return TestClient(app), app.state.jobs


def test_api_needs_the_token(api):
    client, _ = api
    assert client.get("/api/v1/health").status_code == 200
    assert client.post("/api/v1/projects", json={"brand": "x", "topic": "y"}).status_code == 401
    assert client.post("/api/v1/projects", json={"brand": "x", "topic": "y"}, headers={"X-VF-Token": "no"}).status_code == 401
    assert client.get("/api/v1/projects/..%2F..%2Fetc", headers=HEAD).status_code == 404


def test_api_takes_a_video_from_script_to_final_mp4(api):
    client, jobs = api
    pid = client.post("/api/v1/projects", json={"brand": "a-preset-with-no-yaml", "topic": "How a loop works"}, headers=HEAD).json()["id"]
    base = f"/api/v1/projects/{pid}"

    assert client.post(f"{base}/run", headers=HEAD).status_code == 409  # no script yet
    bad = client.put(f"{base}/script", json={"script": script_dict(scenes=[])}, headers=HEAD)
    assert bad.status_code == 422 and "scenes" in bad.json()["error"]
    body = {"script": script_dict(), "style": {"voice_id": "af_heart", "image_style": "thick marker lines"}}
    assert client.put(f"{base}/script", json=body, headers=HEAD).json() == {"id": pid, "scenes": 3, "words": 31}
    assert client.post(f"{base}/run", headers=HEAD).status_code == 409  # not approved
    assert client.post(f"{base}/approve", headers=HEAD).json()["approved"] is True

    run = client.post(f"{base}/run", headers=HEAD)
    assert run.status_code == 202
    job_id = run.json()["job_id"]
    assert client.post(f"{base}/run", headers=HEAD).json()["job_id"] == job_id  # one job per project
    assert client.put(f"{base}/script", json=body, headers=HEAD).status_code == 409  # busy

    jobs.run_job(jobs.get(job_id))  # the worker's turn, run here
    status = client.get(f"/api/v1/jobs/{job_id}", headers=HEAD).json()
    assert (status["state"], status["stage"]) == ("waiting_for_review", "review")

    scenes = client.get(f"{base}/scenes", headers=HEAD).json()["scenes"]
    assert [s["has_image"] for s in scenes] == [True, True, True]
    assert [s["drawn_locally"] for s in scenes] == [False, True, False]
    small = client.get(f"{base}/files/scene/2?w=320", headers=HEAD)
    assert small.status_code == 200 and small.headers["content-type"] == "image/jpeg"
    with Image.open(io.BytesIO(small.content)) as img:
        assert img.width == 320 and img.height > img.width
    assert client.get(f"{base}/files/video", headers=HEAD).status_code == 404

    assert client.post(f"{base}/scenes/1/regen", json={}, headers=HEAD).status_code == 202
    assert client.get(f"{base}/scenes", headers=HEAD).json()["scenes"][0]["regenerating"] is True
    assert client.post(f"{base}/accept-images", headers=HEAD).status_code == 409  # a picture is still being made
    jobs.run_regen(pid, 1, None)
    assert client.get(f"{base}/scenes", headers=HEAD).json()["scenes"][0]["regenerations"] == 1
    assert client.post(f"{base}/scenes/9/regen", json={}, headers=HEAD).status_code == 404

    accepted = client.post(f"{base}/accept-images", headers=HEAD).json()
    assert accepted == {"job_id": job_id, "state": "queued"}
    jobs.run_job(jobs.get(job_id))
    done = client.get(f"/api/v1/jobs/{job_id}", headers=HEAD).json()
    assert done["state"] == "done" and done["progress"] == 100 and done["duration_s"] > 1
    assert done["video_path"].endswith("final.mp4")

    video = client.get(f"{base}/files/video", headers={**HEAD, "Range": "bytes=0-99"})
    assert video.status_code == 206 and len(video.content) == 100
    assert client.get(f"{base}/files/thumbnail/1", headers=HEAD).headers["content-type"] == "image/png"
    meta = json.loads((jobs.settings.projects_dir / pid / "project.json").read_text())
    assert meta["style"] == {"source": "api", "voice_id": "af_heart", "image_style": "thick marker lines"}


def test_a_restart_fails_running_jobs_with_a_plain_message(api, home):
    from vidforge.api import JobManager

    client, jobs = api
    pid = client.post("/api/v1/projects", json={"brand": "money-stories", "topic": "Restart"}, headers=HEAD).json()["id"]
    client.put(f"/api/v1/projects/{pid}/script", json=script_dict(brand="money-stories"), headers=HEAD)
    client.post(f"/api/v1/projects/{pid}/approve", headers=HEAD)
    job_id = client.post(f"/api/v1/projects/{pid}/run", headers=HEAD).json()["job_id"]
    again = JobManager(jobs.settings, fake=True, start=False)
    job = again.get(job_id)
    assert job.state == "failed" and "restarted" in job.error


def test_images_stop_early_when_the_provider_is_down(api, monkeypatch):
    from vidforge import providers
    from vidforge.pipeline import PipelineError, images
    from vidforge.pipeline.runner import make_context

    client, jobs = api
    pid = client.post("/api/v1/projects", json={"brand": "money-stories", "topic": "Down"}, headers=HEAD).json()["id"]
    scenes = [
        {"index": i, "section": "body", "narration": f"Scene number {i} says a few plain words.",
         "image_prompt": f"a figure holding object {i}", "motion": "zoom_in"}
        for i in range(1, 7)
    ]
    client.put(f"/api/v1/projects/{pid}/script", json=script_dict(brand="money-stories", scenes=scenes), headers=HEAD)
    client.post(f"/api/v1/projects/{pid}/approve", headers=HEAD)

    calls = []

    class Down:
        name, price_per_image_usd, prompt_hint, max_concurrency = "fake_down", 0.0, "", 1

        def generate(self, prompt, *a, **k):
            calls.append(prompt)
            raise ProviderError("fake_down network error: ConnectError", retryable=False)

    monkeypatch.setattr(images, "get_image", lambda name, settings: Down())
    monkeypatch.setattr(images, "provider_name", lambda ctx: "fake_down")
    assert providers  # imported for clarity: the registry itself is untouched
    ctx = make_context(jobs.settings, pid, log=lambda _m: None)
    with pytest.raises(PipelineError, match="is not answering"):
        images.run(ctx)
    assert len(calls) == 2  # not all six


def test_slide_videos_keep_the_timeline_mark_off_the_heading():
    """Slides draw their heading top-left, where the mark used to sit; there the mark is one small
    line above the heading, on the right, and a long label shrinks instead of wrapping."""
    size = (1920, 1080)
    marks = [Mark(0.0, 4.0, "00:40", "First Iteration"), Mark(4.0, 8.0, "1957", "x" * 80)]
    ass = render_ass([], CaptionProfile(), size, marks, marks_above_heading=True)
    style = next(line for line in ass.splitlines() if line.startswith("Style: MarkLine,")).split(",")
    font_size, alignment, margin_top = int(style[2]), int(style[18]), int(style[21])
    assert alignment == 9  # top-right
    assert margin_top + font_size < round(1080 * 0.06)  # ends above the slide's heading
    first, long = [line for line in ass.splitlines() if line.startswith("Dialogue: 1,")]
    assert ",MarkLine," in first and "00:40  ·  First Iteration" in first and "\\N" not in first
    assert "\\fs" in long and "\\N" not in long
