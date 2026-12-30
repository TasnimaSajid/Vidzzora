"""How fast each voice speaks. Kokoro runs well above the 150 words a minute the spec first
assumed, so the rate is measured per voice and speed and stored in the brand profile, and
lint sizes scripts from it."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import soundfile as sf

from vidforge.brands import Brand, VoiceProfile
from vidforge.config import SCENE_PAUSE_S, Settings
from vidforge.providers import get_tts
from vidforge.script import Script

FALLBACK_WPM = 150.0
MIN_MINUTES = 8.0

# Narration-style sentences of mixed length, numbers written as spoken: the same kind of text
# the scripts contain. About 300 words, so one measurement takes a minute or two.
STANDARD_PASSAGE = [
    "In the spring of nineteen eighty-five, a businessman opened a video rental store in a quiet strip mall.",
    "Families came on Friday nights, walked the long aisles, and left with a stack of tapes and a bag of popcorn.",
    "Within five years there were more than a thousand stores, and the chain had become a household name.",
    "But every rental came with a due date, and every day past that date cost the customer money.",
    "Some people forgot. Some got busy. Some simply ran a little late, and paid for it.",
    "Over time those small charges added up to hundreds of millions of dollars a year.",
    "That money was easy to collect and cheap to earn, which made it dangerous to depend on.",
    "When the company finally dropped the fees, a large and nearly pure stream of profit disappeared almost overnight.",
    "At the same moment, it was carrying about a billion dollars of new debt, borrowed to pay its owners.",
    "Debt does not cause a downturn. What it decides is how long a business can survive one.",
    "Meanwhile, a small company was mailing discs to subscribers who never paid a late fee at all.",
    "Then came kiosks outside supermarkets, renting the same new releases for one dollar a night.",
    "Squeezed between convenience on one side and low prices on the other, the old model had nowhere to go.",
    "By twenty ten the chain had filed for bankruptcy, and a few years later almost every store was gone.",
    "Today a single franchise in a small Oregon city still rents movies to visitors who come to remember.",
]


@dataclass(frozen=True)
class Pace:
    wpm: float
    measured: bool  # False when it is a fallback or scaled from another speed


@dataclass(frozen=True)
class Measurement:
    voice_id: str
    speed: float
    words: int
    speech_seconds: float
    wpm: float
    took_seconds: float


def speed_key(speed: float) -> str:
    return f"{speed:.2f}"


def pace_for(voice: VoiceProfile, speed: float | None = None) -> Pace:
    """Measured words a minute for this voice at this speed. Falls back to scaling the nearest
    measured speed (speech rate is close to proportional to Kokoro's speed), then to 150."""
    speed = voice.speed if speed is None else speed
    table = {float(k): v for k, v in voice.measured_wpm.items()}
    if speed in table:
        return Pace(table[speed], True)
    if table:
        nearest = min(table, key=lambda s: abs(s - speed))
        return Pace(table[nearest] * speed / nearest, False)
    return Pace(FALLBACK_WPM * speed, False)


def estimate_seconds(script: Script, wpm: float) -> float:
    """Narration time: speech at the measured rate plus the pause after every scene."""
    return script.word_count / wpm * 60 + SCENE_PAUSE_S * len(script.scenes)


def measure_voice(settings: Settings, brand: Brand, speed: float | None = None) -> Measurement:
    speed = brand.voice.speed if speed is None else speed
    tts = get_tts(brand.voice.provider, settings)
    workdir = settings.data_dir / "doctor" / "pacing"
    started = time.perf_counter()
    seconds = 0.0
    for i, sentence in enumerate(STANDARD_PASSAGE):
        out = workdir / f"{brand.voice.voice_id}_{speed_key(speed)}_{i:02d}.wav"
        res = tts.synthesize(sentence, brand.voice.voice_id, speed, out)
        seconds += res.duration_seconds
    words = sum(len(s.split()) for s in STANDARD_PASSAGE)
    return Measurement(
        voice_id=brand.voice.voice_id,
        speed=speed,
        words=words,
        speech_seconds=seconds,
        wpm=round(words / seconds * 60, 1),
        took_seconds=time.perf_counter() - started,
    )


def measure_from_project(project, script: Script, voice_id: str, speed: float) -> Measurement:
    """The rate the voice actually spoke in a project that has already been voiced: total
    words over total speech in the scene WAVs (the pauses between scenes are not counted)."""
    started = time.perf_counter()
    seconds = 0.0
    for scene in script.scenes:
        path = project.audio(scene.index)
        if not path.exists():
            raise FileNotFoundError(f"scene {scene.index} has no audio yet; run the voice stage first")
        seconds += sf.info(path).duration
    return Measurement(voice_id, speed, script.word_count, seconds, round(script.word_count / seconds * 60, 1),
                       time.perf_counter() - started)


def save_measured_wpm(brand_file: Path, speed: float, wpm: float, today: date | None = None) -> None:
    """Write the rate into the brand YAML's voice block, keeping the rest of the file (and its
    comments) as it is."""
    text = brand_file.read_text(encoding="utf-8")
    lines = text.splitlines()
    try:
        v = next(i for i, ln in enumerate(lines) if ln.rstrip() == "voice:")
    except StopIteration as exc:
        raise ValueError(f"{brand_file.name} has no voice: block") from exc
    end = next((i for i in range(v + 1, len(lines)) if lines[i] and not lines[i].startswith(" ")), len(lines))
    block = lines[v + 1:end]

    existing: dict[str, str] = {}
    out: list[str] = []
    i = 0
    while i < len(block):
        if block[i].strip().startswith("measured_wpm:"):
            i += 1
            while i < len(block) and block[i].startswith("    "):
                m = re.match(r'\s+"?([\d.]+)"?:\s*([\d.]+)', block[i])
                if m:
                    existing[m.group(1)] = m.group(2)
                i += 1
            continue
        out.append(block[i])
        i += 1
    existing[speed_key(speed)] = f"{wpm:g}"
    stamp = (today or date.today()).isoformat()
    new_block = [f"  measured_wpm:               # words a minute of speech, from vf measure-voice ({stamp})"]
    new_block += [f'    "{k}": {existing[k]}' for k in sorted(existing)]
    insert_at = next((j + 1 for j, ln in enumerate(out) if ln.strip().startswith("speed:")), len(out))
    out[insert_at:insert_at] = new_block
    lines[v + 1:end] = out
    brand_file.write_text("\n".join(lines) + "\n", encoding="utf-8")


def narration_seconds(project_dir: Path) -> float | None:
    path = project_dir / "narration.wav"
    return sf.info(path).duration if path.exists() else None
