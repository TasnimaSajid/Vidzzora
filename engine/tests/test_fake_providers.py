import soundfile as sf
from PIL import Image

from vidforge.providers import get_image, get_tts
from vidforge.providers.base import ImageProvider, TTSProvider


def test_fake_tts_length_tracks_words(settings, tmp_path):
    tts = get_tts("fake_tts", settings)
    assert isinstance(tts, TTSProvider)
    res = tts.synthesize(" ".join(["word"] * 30), "any", 1.0, tmp_path / "a.wav")
    assert res.cost_usd == 0.0
    assert abs(res.duration_seconds - 12.0) < 0.01  # 30 words at 150 wpm
    info = sf.info(tmp_path / "a.wav")
    assert info.samplerate == res.sample_rate
    assert abs(info.duration - res.duration_seconds) < 0.01


def test_fake_image_is_deterministic(settings, tmp_path):
    img = get_image("fake_image", settings)
    assert isinstance(img, ImageProvider)
    a = img.generate("a cat", 1920, 1080, 7, None, tmp_path / "a.png")
    b = img.generate("a cat", 1920, 1080, 7, None, tmp_path / "b.png")
    c = img.generate("a dog", 1920, 1080, 7, None, tmp_path / "c.png")
    assert a.cost_usd == 0.0
    assert Image.open(a.path).size == (1920, 1080)
    assert a.path.read_bytes() == b.path.read_bytes()
    assert a.path.read_bytes() != c.path.read_bytes()
