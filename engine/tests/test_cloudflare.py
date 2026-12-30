import base64
import io
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from PIL import Image
from pydantic import SecretStr

from vidforge.db import record_cost
from vidforge.providers import get_image
from vidforge.providers.base import ImageProvider, ProviderError, QuotaExceeded
from vidforge.providers.image.cloudflare_flux2_klein4b import CloudflareFlux2Klein4B
from vidforge.providers.image.cloudflare_flux_schnell import CloudflareFluxSchnell, neurons_for
from vidforge.providers.image.util import fit_to
from vidforge.quota import neurons_remaining_today, neurons_used_today, next_reset

TOKEN = "cf-test-token-do-not-log"


def jpeg_b64(size=(1024, 576)) -> str:
    img = Image.new("RGB", size, (200, 30, 30))
    # A green middle band covering 60% of the height: it must survive a 16:9 centre crop.
    band = size[1] * 3 // 10
    img.paste((30, 200, 30), (0, size[1] // 2 - band, size[0], size[1] // 2 + band))
    buf = io.BytesIO()
    img.save(buf, "JPEG")
    return base64.b64encode(buf.getvalue()).decode()


def ok(b64=None, size=(1024, 576)):
    return httpx.Response(
        200, json={"result": {"image": b64 or jpeg_b64(size)}, "success": True, "errors": [], "messages": []}
    )


def cf_error(status, code, message):
    return httpx.Response(
        status, json={"result": None, "success": False, "errors": [{"code": code, "message": message}]}
    )


DAILY_LIMIT = cf_error(429, 4006, "you have used up your daily free allocation of 10,000 neurons, please upgrade")
BUSY = cf_error(429, 3040, "Capacity temporarily exceeded, please try again.")


def mock_client(responses, calls):
    def handler(request: httpx.Request):
        calls.append(request)
        r = responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    return httpx.Client(transport=httpx.MockTransport(handler))


def klein(responses, **kw):
    calls = []
    return CloudflareFlux2Klein4B("acct123", SecretStr(TOKEN), client=mock_client(responses, calls), **kw), calls


def schnell(responses):
    calls = []
    return CloudflareFluxSchnell("acct123", SecretStr(TOKEN), client=mock_client(responses, calls)), calls


# --- klein (default) -----------------------------------------------------------------


def test_klein_sends_multipart_1024x576_and_reports_measured_neurons(tmp_path):
    p, calls = klein([ok()])
    assert isinstance(p, ImageProvider)
    res = p.generate("a brass key", 1920, 1080, 4217, None, tmp_path / "scene.png")

    req = calls[0]
    assert str(req.url).endswith("/accounts/acct123/ai/run/@cf/black-forest-labs/flux-2-klein-4b")
    assert req.headers["authorization"] == f"Bearer {TOKEN}"
    assert req.headers["content-type"].startswith("multipart/form-data")
    body = req.content.decode()
    for field, value in (("prompt", "a brass key"), ("width", "1024"), ("height", "576")):
        assert f'name="{field}"\r\n\r\n{value}\r\n' in body
    assert "seed" not in body and "steps" not in body

    assert (res.original_width, res.original_height) == (1024, 576)
    assert (res.units, res.unit, res.estimated) == (104.2, "neuron", False)
    assert res.cost_usd == 0.0
    assert Image.open(res.path).size == (1920, 1080)
    assert Image.open(tmp_path / "scene_original.jpg").size == (1024, 576)
    assert p.prompt_hint == ""  # true 16:9, so no composition hint


def test_klein_other_sizes_use_whole_tiles_and_stay_estimates(tmp_path):
    p, _ = klein([ok(size=(1536, 864))])
    res = p.generate("x", 1920, 1080, None, None, tmp_path / "a.png")
    assert (res.units, res.estimated) == (156.3, True)  # 3 x 2 whole tiles at 26.05
    from vidforge.providers.image.cloudflare_flux2_klein4b import neurons_for

    assert neurons_for(1024, 576) == 104.2 and neurons_for(1920, 1072) == 312.6


def test_one_request_per_call_no_internal_retries(tmp_path):
    p, calls = klein([BUSY, ok()])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "a.png")
    assert len(calls) == 1
    assert ei.value.retryable and ei.value.units == 0


def test_daily_limit_raises_quota_exceeded(tmp_path):
    p, calls = klein([DAILY_LIMIT])
    with pytest.raises(QuotaExceeded) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "a.png")
    assert len(calls) == 1
    assert not ei.value.retryable
    assert ei.value.resets_at == next_reset()
    assert "00:00 UTC" in str(ei.value) and TOKEN not in str(ei.value)


def test_timeout_is_retryable_and_counts_neurons(tmp_path):
    p, _ = klein([httpx.ReadTimeout("slow")])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "a.png")
    assert ei.value.retryable
    assert (ei.value.units, ei.value.unit, ei.value.estimated) == (104.2, "neuron", True)  # may not have run


def test_5xx_is_retryable_and_auth_error_is_not(tmp_path):
    p, _ = klein([httpx.Response(502, text="bad gateway")])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "a.png")
    assert ei.value.retryable

    p, _ = klein([cf_error(401, 10000, "Authentication error")])
    with pytest.raises(ProviderError, match="Authentication error") as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "a.png")
    assert not ei.value.retryable and not isinstance(ei.value, QuotaExceeded)
    assert TOKEN not in str(ei.value)


def test_unreadable_image_still_reports_neurons(tmp_path):
    p, _ = klein([ok("bm90IGFuIGltYWdl")])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "a.png")
    assert (ei.value.units, ei.value.unit) == (104.2, "neuron")


def test_prompt_is_capped_at_2048_chars(tmp_path):
    p, calls = klein([ok()])
    p.generate("x" * 5000, 1920, 1080, None, None, tmp_path / "a.png")
    assert "x" * 2048 in calls[0].content.decode() and "x" * 2049 not in calls[0].content.decode()


# --- schnell (selectable fallback) ---------------------------------------------------


def test_schnell_request_shape_and_crop(tmp_path):
    p, calls = schnell([ok(size=(1024, 1024))])
    res = p.generate("a brass key", 1920, 1080, 4217, None, tmp_path / "scene.png")
    assert str(calls[0].url).endswith("/ai/run/@cf/black-forest-labs/flux-1-schnell")
    assert json.loads(calls[0].content) == {"prompt": "a brass key", "steps": 4}
    assert (res.original_width, res.original_height) == (1024, 1024)
    assert (res.units, res.unit, res.estimated) == (57.6, "neuron", True)
    out = Image.open(res.path)
    assert out.size == (1920, 1080)
    for y in (5, 540, 1075):  # the crop kept the middle band
        r, g, _ = out.getpixel((960, y))
        assert g > r
    assert "empty space above and below" in p.prompt_hint


def test_schnell_neuron_formula():
    assert neurons_for(1024, 1024, 4) == 57.6  # 4 tiles * 4.8 + 4 steps * 9.6
    assert neurons_for(512, 512, 4) == 43.2


# --- shared --------------------------------------------------------------------------


def test_fit_to_crops_wide_and_tall():
    assert fit_to(Image.new("RGB", (1024, 1024)), 1920, 1080).size == (1920, 1080)
    assert fit_to(Image.new("RGB", (3000, 1000)), 1920, 1080).size == (1920, 1080)
    assert fit_to(Image.new("RGB", (1024, 576)), 1920, 1080).size == (1920, 1080)


def test_quota_counts_only_todays_neurons(settings):
    record_cost(settings, provider="cloudflare_flux2_klein4b", cost_usd=0, units=150, unit="neuron", estimated=True)
    record_cost(settings, provider="cloudflare_flux_schnell", cost_usd=0, units=57.6, unit="neuron", estimated=True)
    record_cost(settings, provider="minimax_image01", cost_usd=0.0035)  # images are not Neurons
    assert neurons_used_today(settings) == pytest.approx(207.6)
    assert neurons_remaining_today(settings) == pytest.approx(10_000 - 207.6)
    tomorrow = datetime.now(timezone.utc) + timedelta(days=1)
    assert neurons_used_today(settings, tomorrow) == 0  # resets at 00:00 UTC


def test_registry_default_is_klein_and_others_stay_selectable(settings):
    settings.cloudflare_account_id = "acct"
    settings.cloudflare_api_token = SecretStr(TOKEN)
    assert settings.image_provider == "cloudflare_flux2_klein4b"
    assert get_image(None, settings).name == "cloudflare_flux2_klein4b"
    assert get_image("cloudflare_flux_schnell", settings).name == "cloudflare_flux_schnell"
    with pytest.raises(ValueError, match="MINIMAX_API_KEY"):
        get_image("minimax_image01", settings)
    settings.minimax_api_key = SecretStr("k")
    assert get_image("minimax_image01", settings).name == "minimax_image01"
    with pytest.raises(ValueError, match="Unknown image provider"):
        get_image("dall-e", settings)
    assert TOKEN not in repr(settings)


def test_env_selects_provider(home, monkeypatch):
    from vidforge.config import load_settings

    monkeypatch.setenv("VF_IMAGE_PROVIDER", "minimax_image01")
    s = load_settings(home)
    assert s.image_provider == "minimax_image01"
