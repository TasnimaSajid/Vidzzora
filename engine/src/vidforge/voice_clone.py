"""The user's own voice, copied from a short recording and spoken by the engine itself.

Pocket TTS (Kyutai) runs on the CPU through sherpa-onnx, so there is no paid service and no
graphics card involved. The model needs no training: each time it speaks, it listens to the
stored recording and carries on in that voice. English only.

A recording lives in data/voices/<voice id>.wav. The web app makes the id, asks the user to
confirm that the voice is their own, and deletes the recording when the user does.
"""

from __future__ import annotations

import re
import threading
from pathlib import Path

import numpy as np
import soundfile as sf

from vidforge import supplied_voice
from vidforge.clone_model import is_installed
from vidforge.config import Settings
from vidforge.project import Project
from vidforge.supplied_voice import SAMPLE_RATE, SuppliedAudioError

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{7,63}$")
MIN_SAMPLE_S = 8.0
MAX_SAMPLE_S = 30.0  # the model listens to the start of it; more only takes up space
THREADS = 2  # measured: more threads are slower
STEPS = 5
TRIES = 3
# Seconds per word outside this range mean that words were dropped or noise was added.
MIN_S_PER_WORD, MAX_S_PER_WORD = 0.16, 0.9

SAMPLE_TEXT = "This is my voice, made by Vidzzora. Stay with me, and by the end you will know the whole story."


class CloneUnavailable(Exception):
    """The model is not installed on this computer; the message is for the user."""


class NoSuchVoice(Exception):
    """There is no recording with this id."""


def voices_dir(settings: Settings) -> Path:
    return settings.data_dir / "voices"


def voice_file(settings: Settings, voice_id: str) -> Path:
    if not _ID_RE.match(voice_id):
        raise NoSuchVoice("no such voice")
    return voices_dir(settings) / f"{voice_id}.wav"


def save_voice(settings: Settings, voice_id: str, data: bytes) -> float:
    """Keep the recording that a voice is copied from. Returns the seconds that are used."""
    out = voice_file(settings, voice_id)
    samples = supplied_voice.trim_edges(supplied_voice.decode(settings.ffmpeg, data))
    if len(samples) < MIN_SAMPLE_S * SAMPLE_RATE:
        raise SuppliedAudioError("The recording is too short. Speak for at least 10 seconds; 20 to 30 is best.")
    samples = samples[: int(MAX_SAMPLE_S * SAMPLE_RATE)]
    # A quiet recording would give a quiet voice.
    samples = samples * (0.7 / max(float(np.abs(samples).max()), 1e-6))
    out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(out, samples, SAMPLE_RATE, subtype="PCM_16")
    return round(len(samples) / SAMPLE_RATE, 1)


def delete_voice(settings: Settings, voice_id: str) -> None:
    voice_file(settings, voice_id).unlink(missing_ok=True)


class PocketCloner:
    """The loaded model. It speaks one text at a time, because one already uses the CPU fully."""

    def __init__(self, model_dir: Path):
        self.model_dir = model_dir
        self._tts = None
        self._lock = threading.Lock()

    def _engine(self):
        if self._tts is None:
            if not is_installed(self.model_dir):
                raise CloneUnavailable("Voice cloning is not installed yet. Run setup again to download it.")
            try:
                import sherpa_onnx
            except ImportError as exc:
                raise CloneUnavailable("Voice cloning is not installed yet. Run setup again to add it.") from exc
            d = self.model_dir
            pocket = sherpa_onnx.OfflineTtsPocketModelConfig(
                lm_flow=str(d / "lm_flow.int8.onnx"),
                lm_main=str(d / "lm_main.int8.onnx"),
                encoder=str(d / "encoder.onnx"),
                decoder=str(d / "decoder.int8.onnx"),
                text_conditioner=str(d / "text_conditioner.onnx"),
                vocab_json=str(d / "vocab.json"),
                token_scores_json=str(d / "token_scores.json"),
            )
            self._tts = sherpa_onnx.OfflineTts(
                sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(pocket=pocket, num_threads=THREADS))
            )
        return self._tts

    def speak(self, text: str, recording: Path) -> np.ndarray:
        with self._lock:
            tts = self._engine()
            import sherpa_onnx

            samples, rate = sf.read(recording, dtype="float32", always_2d=False)
            config = sherpa_onnx.GenerationConfig()
            config.reference_audio = samples
            config.reference_sample_rate = rate
            config.num_steps = STEPS
            config.extra = {"max_reference_audio_len": str(int(MAX_SAMPLE_S))}
            audio = tts.generate(text, config)
        if audio.sample_rate != SAMPLE_RATE:
            raise RuntimeError(f"the voice model answered at {audio.sample_rate} Hz")
        return np.asarray(audio.samples, dtype=np.float32)


class FakeCloner:
    """A hum as long as the words would take, for tests and dry runs."""

    def speak(self, text: str, recording: Path) -> np.ndarray:
        t = np.arange(int(max(1, len(text.split())) * 0.4 * SAMPLE_RATE), dtype=np.float32) / SAMPLE_RATE
        return (0.1 * np.sin(2 * np.pi * 180 * t)).astype(np.float32)


_cloners: dict[str, PocketCloner] = {}


def get_cloner(settings: Settings, *, fake: bool = False):
    if fake:
        return FakeCloner()
    # The model takes a moment to load, so one instance is kept.
    return _cloners.setdefault(str(settings.clone_model_dir), PocketCloner(settings.clone_model_dir))


def _sounds_complete(samples: np.ndarray, text: str) -> bool:
    words = max(1, len(text.split()))
    return words < 4 or MIN_S_PER_WORD <= len(samples) / SAMPLE_RATE / words <= MAX_S_PER_WORD


def read_aloud(settings: Settings, voice_id: str, text: str, *, fake: bool = False) -> np.ndarray:
    """The text in the user's voice, without silence around it."""
    recording = voice_file(settings, voice_id)
    if not recording.is_file():
        raise NoSuchVoice("The recording of this voice is gone. Make your voice again on the Voice page.")
    text = " ".join(text.split())
    if not text:
        raise SuppliedAudioError("There are no words to read.")
    cloner = get_cloner(settings, fake=fake)
    for _ in range(TRIES):
        # The model varies a little each time, so a bad reading is simply made again.
        samples = cloner.speak(text, recording)
        if len(samples) and _sounds_complete(samples, text):
            return supplied_voice.trim_edges(samples)
    raise SuppliedAudioError("Your voice could not read this scene cleanly. Try again, or change its words a little.")


def speak_scene(settings: Settings, project: Project, index: int, voice_id: str, text: str, tag: str, *, fake: bool = False) -> float:
    """Read one scene in the user's voice and store it beside the recordings. Returns its length."""
    samples = read_aloud(settings, voice_id, text, fake=fake)
    supplied_voice.write_scene(project, index, samples, tag, supplied_voice.CLONE)
    return round(len(samples) / SAMPLE_RATE, 2)
