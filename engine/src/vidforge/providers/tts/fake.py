"""A quiet hum whose length tracks the text, so timings and loudness in dry runs behave
like real speech. (Pure silence cannot be loudness-normalised.)"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from vidforge.providers.base import AudioResult

SAMPLE_RATE = 24_000
WORDS_PER_MINUTE = 150


class FakeTTS:
    name = "fake_tts"

    def synthesize(self, text: str, voice: str, speed: float, out_path: Path) -> AudioResult:
        words = max(1, len(text.split()))
        duration = round(words * 60 / WORDS_PER_MINUTE / speed, 3)
        t = np.arange(int(duration * SAMPLE_RATE), dtype=np.float32) / SAMPLE_RATE
        # A 180 Hz tone pulsing about four times a second, roughly the rhythm of syllables.
        envelope = 0.5 + 0.5 * np.sin(2 * np.pi * 4 * t)
        samples = (0.1 * envelope * np.sin(2 * np.pi * 180 * t)).astype(np.float32)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(out_path, samples, SAMPLE_RATE, subtype="PCM_16")
        return AudioResult(out_path, len(samples) / SAMPLE_RATE, SAMPLE_RATE, 0.0)
