"""Every request attempt must become its own ledger row."""

import httpx
import pytest
from sqlmodel import Session, select

from tests.test_cloudflare import BUSY, DAILY_LIMIT, cf_error, klein, ok
from vidforge.cost import format_summary, summarize
from vidforge.db import engine
from vidforge.ledger import generate_image_logged
from vidforge.models import CostEvent
from vidforge.providers.base import ProviderError, QuotaExceeded


def rows(settings):
    with Session(engine(settings)) as s:
        return s.exec(select(CostEvent).order_by(CostEvent.id)).all()


def gen(settings, provider, tmp_path, **kw):
    return generate_image_logged(
        settings, provider, prompt="a key", width=1920, height=1080, out_path=tmp_path / "a.png",
        project_id="p1", scene_index=3, note="scene 3", sleep=lambda s: None, **kw,
    )


def test_success_writes_one_measured_row(settings, tmp_path):
    p, calls = klein([ok()])
    gen(settings, p, tmp_path)
    (r,) = rows(settings)
    assert len(calls) == 1
    assert (r.provider, r.units, r.unit, r.estimated) == ("cloudflare_flux2_klein4b", 104.2, "neuron", False)
    assert (r.attempt, r.outcome, r.project_id, r.scene_index, r.owner_id) == (1, "ok", "p1", 3, "local")


def test_each_retry_attempt_is_its_own_row(settings, tmp_path):
    p, calls = klein([BUSY, httpx.ReadTimeout("slow"), httpx.Response(502, text="bad gateway"), ok()])
    gen(settings, p, tmp_path)
    assert len(calls) == 4
    got = [(r.attempt, r.outcome, r.units) for r in rows(settings)]
    assert got == [
        (1, "retry", 0.0),  # rate limit: rejected, nothing ran
        (2, "retry", 104.2),  # timeout: may have run, so its Neurons are counted (as an estimate)
        (3, "retry", 0.0),
        (4, "ok", 104.2),
    ]
    assert "3040" in rows(settings)[0].note and "timed out" in rows(settings)[1].note


def test_gives_up_after_three_retries(settings, tmp_path):
    p, calls = klein([httpx.Response(500, text="boom")] * 4)
    with pytest.raises(ProviderError):
        gen(settings, p, tmp_path, retries=3)
    assert len(calls) == 4
    assert [r.outcome for r in rows(settings)] == ["retry", "retry", "retry", "failed"]


def test_4xx_fails_fast(settings, tmp_path):
    p, calls = klein([cf_error(400, 5006, "prompt rejected")])
    with pytest.raises(ProviderError, match="prompt rejected"):
        gen(settings, p, tmp_path)
    assert len(calls) == 1
    assert [(r.attempt, r.outcome) for r in rows(settings)] == [(1, "failed")]


def test_daily_limit_is_recorded_and_never_retried(settings, tmp_path):
    p, calls = klein([DAILY_LIMIT, ok()])
    with pytest.raises(QuotaExceeded):
        gen(settings, p, tmp_path)
    assert len(calls) == 1
    (r,) = rows(settings)
    assert (r.outcome, r.units) == ("quota_stop", 0.0)


def test_ledger_estimate_does_not_block_calls(settings, tmp_path):
    """The ledger is only an estimate: even if it says the allowance is gone, the call is
    made, and only Cloudflare's own error stops the run."""
    from vidforge.db import record_cost

    record_cost(settings, provider="cloudflare_flux2_klein4b", cost_usd=0, units=20_000, unit="neuron", estimated=True)
    p, calls = klein([ok()])
    gen(settings, p, tmp_path)
    assert len(calls) == 1


def test_cost_output_labels_estimates(settings, tmp_path):
    p, _ = klein([BUSY, ok()])
    gen(settings, p, tmp_path)
    text = "\n".join(format_summary(summarize(settings, "p1")))
    assert "104.2 Neurons" in text and "(estimate)" not in text
    assert "2 requests, 1 failed or retried" in text
    assert "real stop signal" in text
    other = "\n".join(format_summary(summarize(settings, "another-project")))
    assert "no provider calls recorded" in other


def test_retry_waits_as_long_as_the_provider_asks(settings, tmp_path):
    class RateLimited:
        name = "pollinations_flux"

        def __init__(self):
            self.calls = 0

        def generate(self, prompt, width, height, seed, reference_image, out_path):
            self.calls += 1
            if self.calls == 1:
                raise ProviderError("rate limited", retryable=True, retry_after=40.0)
            return klein([ok()])[0].generate(prompt, width, height, seed, reference_image, out_path)

    slept = []
    generate_image_logged(
        settings, RateLimited(), prompt="a key", width=1920, height=1080, out_path=tmp_path / "a.png",
        sleep=slept.append,
    )
    assert slept == [40.0]


def test_a_busy_service_is_waited_out_for_minutes(settings, tmp_path):
    """Nine 'busy, retry in 12 s' answers in a row are more than the retry count allows, but
    well inside the patience window, so the tenth try is made and succeeds."""

    class Busy:
        name = "pollinations_flux"

        def __init__(self):
            self.calls = 0

        def generate(self, prompt, width, height, seed, reference_image, out_path):
            self.calls += 1
            if self.calls <= 9:
                raise ProviderError("busy (HTTP 503)", retryable=True, retry_after=12.0)
            return klein([ok()])[0].generate(prompt, width, height, seed, reference_image, out_path)

    now = [0.0]
    slept = []

    def sleep(s):
        slept.append(s)
        now[0] += s

    busy = Busy()
    generate_image_logged(
        settings, busy, prompt="a key", width=1920, height=1080, out_path=tmp_path / "a.png",
        sleep=sleep, clock=lambda: now[0],
    )
    assert busy.calls == 10 and len(slept) == 9
    assert min(slept) >= 12.0 and max(slept) <= 60.0
    assert [r.outcome for r in rows(settings)] == ["retry"] * 9 + ["ok"]


def test_patience_with_a_busy_service_runs_out(settings, tmp_path):
    class AlwaysBusy:
        name = "pollinations_flux"

        def __init__(self):
            self.calls = 0

        def generate(self, prompt, width, height, seed, reference_image, out_path):
            self.calls += 1
            raise ProviderError("busy (HTTP 503)", retryable=True, retry_after=12.0)

    now = [0.0]

    def sleep(s):
        now[0] += s

    busy = AlwaysBusy()
    with pytest.raises(ProviderError):
        generate_image_logged(
            settings, busy, prompt="a key", width=1920, height=1080, out_path=tmp_path / "a.png",
            sleep=sleep, clock=lambda: now[0],
        )
    assert busy.calls > settings.image_retries + 1
    assert settings.image_patience_s <= now[0] <= settings.image_patience_s + 60
    assert rows(settings)[-1].outcome == "failed"
