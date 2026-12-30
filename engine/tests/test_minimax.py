import base64
import io
import json

import httpx
import pytest
from PIL import Image
from pydantic import SecretStr

from vidforge.providers.base import ProviderError
from vidforge.providers.image.minimax_image01 import API_URL, MiniMaxImage01

KEY = "sk-test-do-not-log"


def _png_b64(size=(2048, 1152)) -> str:
    buf = io.BytesIO()
    Image.new("RGB", size, (10, 120, 130)).save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


def _ok(b64=None):
    return httpx.Response(
        200,
        json={
            "id": "req-1",
            "data": {"image_urls": None, "image_base64": [b64 or _png_b64()]},
            "metadata": {"success_count": 1, "failed_count": 0},
            "base_resp": {"status_code": 0, "status_msg": "success"},
        },
    )


def _provider(responses):
    calls = []

    def handler(request: httpx.Request):
        calls.append(request)
        r = responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    client = httpx.Client(transport=httpx.MockTransport(handler))
    return MiniMaxImage01(SecretStr(KEY), client=client), calls


def test_success_requests_16x9_and_resizes(tmp_path):
    p, calls = _provider([_ok()])
    res = p.generate("a key", 1920, 1080, 4217, None, tmp_path / "x.png")
    assert (res.width, res.height) == (1920, 1080)
    assert Image.open(res.path).size == (1920, 1080)
    assert res.cost_usd == pytest.approx(0.0035)
    assert (res.units, res.unit, res.estimated) == (1.0, "image", False)
    assert res.provider_request_id == "req-1"
    req = calls[0]
    assert str(req.url) == API_URL
    assert req.headers["authorization"] == f"Bearer {KEY}"
    body = json.loads(req.content)
    assert (body["width"], body["height"]) == (2048, 1152)
    assert body["seed"] == 4217 and body["model"] == "image-01"
    assert "aspect_ratio" not in body  # it would override width/height


def test_small_image_is_upscaled(tmp_path):
    p, _ = _provider([_ok(_png_b64((1280, 720)))])
    res = p.generate("a key", 1920, 1080, None, None, tmp_path / "x.png")
    assert Image.open(res.path).size == (1920, 1080)


def test_one_request_per_call_and_retryable_flags(tmp_path):
    p, calls = _provider([httpx.Response(503, text="busy")])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "x.png")
    assert len(calls) == 1 and ei.value.retryable and ei.value.cost_usd == 0

    p, _ = _provider([httpx.ReadTimeout("slow")])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "x.png")
    assert ei.value.retryable and ei.value.cost_usd == pytest.approx(0.0035)  # may have been charged


def test_4xx_fails_fast_with_provider_message(tmp_path):
    p, calls = _provider([httpx.Response(400, text="prompt too long")])
    with pytest.raises(ProviderError, match="prompt too long") as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "x.png")
    assert len(calls) == 1
    assert not ei.value.retryable and ei.value.cost_usd == 0
    assert KEY not in str(ei.value)


def test_base_resp_errors(tmp_path):
    auth_fail = httpx.Response(200, json={"base_resp": {"status_code": 1004, "status_msg": "auth failed"}})
    p, _ = _provider([auth_fail])
    with pytest.raises(ProviderError, match="1004") as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "x.png")
    assert not ei.value.retryable

    rate = httpx.Response(200, json={"base_resp": {"status_code": 1002, "status_msg": "rate limit"}})
    p, _ = _provider([rate])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "y.png")
    assert ei.value.retryable


def test_unreadable_image_still_reports_cost(tmp_path):
    p, _ = _provider([_ok("bm90IGFuIGltYWdl")])
    with pytest.raises(ProviderError) as ei:
        p.generate("a key", 1920, 1080, None, None, tmp_path / "x.png")
    assert ei.value.cost_usd == pytest.approx(0.0035)
