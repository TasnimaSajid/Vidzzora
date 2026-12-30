from pydantic import SecretStr
from sqlmodel import Session, select
from typer.testing import CliRunner

from tests.conftest import requires_ffmpeg
from vidforge import doctor
from vidforge.cli import app
from vidforge.config import read_local_config
from vidforge.db import engine
from vidforge.models import CostEvent
from vidforge.providers.base import ImageResult, QuotaExceeded
from vidforge.providers.image.fake import FakeImage
from vidforge.quota import next_reset
from vidforge.render import ffmpeg as ff


def test_encoder_detection_order(settings, monkeypatch):
    tried = []

    def fake_works(ffmpeg, enc, workdir):
        tried.append(enc)
        return enc == "h264_amf"

    monkeypatch.setattr(ff, "encoder_works", fake_works)
    c = doctor.check_encoder(settings)
    assert c.status is doctor.Status.OK
    assert tried == ["h264_qsv", "h264_amf"]
    assert read_local_config(settings.local_config_path).encoder == "h264_amf"


def test_configured_encoder_is_respected(settings, monkeypatch):
    settings.encoder = "libx264"
    monkeypatch.setattr(ff, "encoder_works", lambda f, enc, w: enc == "libx264")
    c = doctor.check_encoder(settings)
    assert c.status is doctor.Status.OK and "configured" in c.detail


def test_image_check_uses_default_provider_and_needs_opt_in(settings):
    assert settings.image_provider == "pollinations_flux"  # no key set: the keyless provider
    settings.image_provider_override = "cloudflare_flux2_klein4b"
    c = doctor.check_image(settings, paid=True)
    assert c.status is doctor.Status.FAIL
    assert "CLOUDFLARE_ACCOUNT_ID" in c.detail and "CLOUDFLARE_API_TOKEN" in c.detail

    settings.cloudflare_account_id = "acct"
    settings.cloudflare_api_token = SecretStr("tok-secret")
    settings.image_provider_override = None
    assert settings.image_provider == "cloudflare_flux2_klein4b"  # both keys set: Cloudflare
    c = doctor.check_image(settings, paid=False)
    assert c.status is doctor.Status.SKIP
    assert "free Neurons used today by the ledger" in c.detail
    assert "tok-secret" not in c.detail


def test_image_check_respects_configured_fallback(settings):
    settings.image_provider_override = "minimax_image01"
    c = doctor.check_image(settings, paid=True)
    assert c.status is doctor.Status.FAIL and "MINIMAX_API_KEY" in c.detail


def _ledger(settings):
    with Session(engine(settings)) as s:
        return s.exec(select(CostEvent)).all()


def test_paid_image_check_records_neurons(settings, monkeypatch):
    settings.cloudflare_account_id = "acct"
    settings.cloudflare_api_token = SecretStr("tok")

    class Klein(FakeImage):
        name = "cloudflare_flux2_klein4b"

        def generate(self, *a, **kw):
            r = super().generate(*a, **kw)
            return ImageResult(r.path, r.width, r.height, 0.0, None, 104.2, "neuron", False, 1024, 576)

    monkeypatch.setattr(doctor, "get_image", lambda name, s: Klein())
    c = doctor.check_image(settings, paid=True)
    assert c.status is doctor.Status.OK
    assert "original 1024x576" in c.detail and "104.2 Neurons." in c.detail
    rows = _ledger(settings)
    assert [(r.provider, r.units, r.unit, r.estimated, r.outcome, r.note) for r in rows] == [
        ("cloudflare_flux2_klein4b", 104.2, "neuron", False, "ok", "vf doctor")
    ]


def test_daily_limit_is_reported_and_recorded(settings, monkeypatch):
    settings.cloudflare_account_id = "acct"
    settings.cloudflare_api_token = SecretStr("tok")

    class Exhausted(FakeImage):
        name = "cloudflare_flux2_klein4b"

        def generate(self, *a, **kw):
            raise QuotaExceeded("free daily Neurons used up", resets_at=next_reset())

    monkeypatch.setattr(doctor, "get_image", lambda name, s: Exhausted())
    c = doctor.check_image(settings, paid=True)
    assert c.status is doctor.Status.FAIL and "used up" in c.detail
    assert [(r.outcome, r.units) for r in _ledger(settings)] == [("quota_stop", 0.0)]


def test_kokoro_missing_model_fails_cleanly(settings):
    c = doctor.check_kokoro(settings)
    assert c.status is doctor.Status.FAIL and "missing" in c.detail


def test_crashing_check_is_reported_not_raised(settings, monkeypatch):
    def boom(s):
        raise RuntimeError("onnx exploded")

    monkeypatch.setattr(doctor, "check_kokoro", boom)
    monkeypatch.setattr(doctor, "check_encoder", lambda s, r: doctor.Check("Encoder", doctor.Status.OK, ""))
    results = doctor.run_checks(settings)
    kokoro = next(c for c in results if c.name == "Kokoro")
    assert kokoro.status is doctor.Status.FAIL and "onnx exploded" in kokoro.detail
    assert [c.name for c in results][-1] == "Free disk"  # later checks still ran


@requires_ffmpeg
def test_real_ffmpeg_probe_and_libx264(settings):
    info = ff.probe_ffmpeg("ffmpeg")
    assert info is not None and info.major >= 6
    assert ff.encoder_works("ffmpeg", "libx264", settings.data_dir / "probe")


def test_cli_version():
    result = CliRunner().invoke(app, ["version"])
    assert result.exit_code == 0 and result.stdout.strip()
