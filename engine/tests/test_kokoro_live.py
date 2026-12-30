import pytest

from vidforge.providers import get_tts

pytestmark = pytest.mark.live


def test_kokoro_speed_changes_length(settings, tmp_path):
    """Guards the int32-speed workaround: 0.95 must be slower than 1.0, not silence or a crash."""
    from pathlib import Path

    repo = Path(__file__).resolve().parents[1]
    settings.kokoro_model = repo / "models/kokoro/kokoro-v1.0.onnx"
    settings.kokoro_voices = repo / "models/kokoro/voices-v1.0.bin"
    if not settings.kokoro_model.exists():
        pytest.skip("Kokoro model not downloaded")
    tts = get_tts("kokoro_local", settings)
    text = "The pyramids were built by paid workers, not slaves."
    normal = tts.synthesize(text, "am_michael", 1.0, tmp_path / "a.wav")
    slow = tts.synthesize(text, "am_michael", 0.95, tmp_path / "b.wav")
    assert normal.duration_seconds > 1.5
    assert slow.duration_seconds > normal.duration_seconds
