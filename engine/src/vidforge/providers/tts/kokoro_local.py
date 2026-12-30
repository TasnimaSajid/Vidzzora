"""Kokoro text-to-speech through kokoro-onnx, on CPU. Free."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from vidforge.providers.base import AudioResult, ProviderError

_ONNX_DTYPES = {"tensor(float)": np.float32, "tensor(int32)": np.int32, "tensor(int64)": np.int64}


class _SpeedFixSession:
    """kokoro-onnx 0.4.5-0.4.7 feeds `speed` as int32 to exports that use `input_ids`,
    but the v1.0 model declares it float — so the call fails, and a speed like 0.95
    would truncate to 0. This proxy re-feeds the real speed in the dtype the model wants."""

    def __init__(self, sess):
        self._sess = sess
        self.speed = 1.0
        declared = {i.name: i.type for i in sess.get_inputs()}
        self._speed_dtype = _ONNX_DTYPES.get(declared.get("speed", ""), np.float32)

    def run(self, output_names, input_feed, *args, **kwargs):
        if "speed" in input_feed:
            input_feed = {**input_feed, "speed": np.array([self.speed], dtype=self._speed_dtype)}
        return self._sess.run(output_names, input_feed, *args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._sess, name)


class KokoroLocal:
    name = "kokoro_local"

    def __init__(self, model_path: Path, voices_path: Path, lang: str = "en-us"):
        self.model_path = model_path
        self.voices_path = voices_path
        self.lang = lang
        self._kokoro = None

    def _engine(self):
        if self._kokoro is None:
            for p in (self.model_path, self.voices_path):
                if not p.exists():
                    raise ProviderError(f"Kokoro model file missing: {p}")
            from kokoro_onnx import Kokoro

            self._kokoro = Kokoro(str(self.model_path), str(self.voices_path))
            self._kokoro.sess = _SpeedFixSession(self._kokoro.sess)
        return self._kokoro

    def voices(self) -> list[str]:
        return sorted(self._engine().get_voices())

    def synthesize(self, text: str, voice: str, speed: float, out_path: Path) -> AudioResult:
        engine = self._engine()
        if voice not in engine.get_voices():
            raise ProviderError(f"Kokoro voice {voice!r} is not installed")
        engine.sess.speed = speed
        samples, sample_rate = engine.create(text, voice=voice, speed=speed, lang=self.lang)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(out_path, samples, sample_rate, subtype="PCM_16")
        return AudioResult(out_path, len(samples) / sample_rate, sample_rate, 0.0)
