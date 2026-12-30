"""Narration the web app supplies instead of the built-in computer voice.

A user can record the script themselves: the app then sends one audio file per scene, which is
converted here to the same WAV the voice stage writes. Or the engine reads it in a copy of the
user's voice (voice_clone.py), which is stored here too. The voice stage then uses this audio in
place of the built-in voice, so the scenes are timed to it.

Recordings live in <project>/voice_in/ and cloned readings in <project>/voice_clone/, so that
neither ever replaces the other. Each folder has scene_NNN.wav files plus voice_in.json, which
keeps a short tag per scene (the app uses it to tell whether the audio still matches the words).
"""

from __future__ import annotations

import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

from vidforge.project import PROJECT_FILE, Project, _write_atomic

SAMPLE_RATE = 24000  # the rate Kokoro writes, so mixed projects never differ
RECORDING, CLONE = "recording", "clone"
VOICE_DIRS = {RECORDING: "voice_in", CLONE: "voice_clone"}
CLONE_TAG = "cln-"  # how the app marks a cloned reading
INDEX_FILE = "voice_in.json"
MAX_BYTES = 60 * 1024 * 1024
MAX_SCENE_S = 180.0
MAX_RECORDING_S = 3600.0  # a tiny file can hold days of audio, which would fill the memory
# The kinds of file accepted, by content. Playlists are not among them: they make FFmpeg open other files.
AUDIO_FORMATS = "wav,mp3,ogg,flac,aac,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aiff,caf"
SILENCE_DB = -42.0  # quieter than this counts as a pause
EDGE_PAD_S = 0.12  # silence kept before and after the voice when the edges are trimmed


class SuppliedAudioError(Exception):
    """The audio could not be used; the message is one plain sentence for the user."""


def voice_dir(project: Project, kind: str = RECORDING) -> Path:
    return project.dir / VOICE_DIRS[kind]


def scene_file(project: Project, index: int, kind: str = RECORDING) -> Path:
    return voice_dir(project, kind) / f"scene_{index:03d}.wav"


def _index(project: Project, kind: str = RECORDING) -> dict[str, dict]:
    path = voice_dir(project, kind) / INDEX_FILE
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save_index(project: Project, data: dict[str, dict], kind: str = RECORDING) -> None:
    voice_dir(project, kind).mkdir(parents=True, exist_ok=True)
    _write_atomic(voice_dir(project, kind) / INDEX_FILE, json.dumps(data, indent=2, sort_keys=True))


def decode(ffmpeg: str, data: bytes) -> np.ndarray:
    """Any audio FFmpeg can read (webm, ogg, mp3, m4a, wav...) to mono float32 at SAMPLE_RATE."""
    if not data:
        raise SuppliedAudioError("The audio file is empty.")
    if len(data) > MAX_BYTES:
        raise SuppliedAudioError("The audio file is larger than 60 MB.")
    with tempfile.TemporaryDirectory() as tmp:
        src, out = Path(tmp) / "in.bin", Path(tmp) / "out.wav"
        src.write_bytes(data)
        proc = subprocess.run(
            [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
             "-protocol_whitelist", "file", "-format_whitelist", AUDIO_FORMATS, "-i", str(src),
             "-t", str(MAX_RECORDING_S + 1),
             "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(out)],
            capture_output=True, text=True, timeout=300,
        )
        if proc.returncode != 0 or not out.exists():
            raise SuppliedAudioError("That file could not be read as audio. Try MP3, WAV, M4A or WebM.")
        samples, _sr = sf.read(out, dtype="float32", always_2d=False)
    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    if len(samples) > SAMPLE_RATE * MAX_RECORDING_S:
        raise SuppliedAudioError("The recording is longer than an hour.")
    if len(samples) < SAMPLE_RATE * 0.3:
        raise SuppliedAudioError("The recording is shorter than a third of a second.")
    return samples.astype(np.float32)


def _frame_db(samples: np.ndarray, frame: int) -> np.ndarray:
    n = len(samples) // frame
    if n == 0:
        return np.array([-120.0])
    blocks = samples[: n * frame].reshape(n, frame)
    rms = np.sqrt(np.mean(blocks**2, axis=1)) + 1e-9
    return 20 * np.log10(rms)


def trim_edges(samples: np.ndarray) -> np.ndarray:
    """Cut long silence before the first word and after the last, keeping a short breath."""
    frame = SAMPLE_RATE // 100  # 10 ms
    loud = np.nonzero(_frame_db(samples, frame) > SILENCE_DB)[0]
    if len(loud) == 0:
        raise SuppliedAudioError("The recording is silent. Check the microphone and try again.")
    pad = int(EDGE_PAD_S * SAMPLE_RATE)
    start = max(0, loud[0] * frame - pad)
    end = min(len(samples), (loud[-1] + 1) * frame + pad)
    return samples[start:end]


def save_scene(ffmpeg: str, project: Project, index: int, data: bytes, tag: str = "") -> float:
    """Store one scene's audio. Returns its length in seconds."""
    samples = trim_edges(decode(ffmpeg, data))
    seconds = len(samples) / SAMPLE_RATE
    if seconds > MAX_SCENE_S:
        raise SuppliedAudioError("One scene's audio can be at most 3 minutes long.")
    write_scene(project, index, samples, tag)
    return round(seconds, 2)


def write_scene(project: Project, index: int, samples: np.ndarray, tag: str, kind: str = RECORDING) -> None:
    out = scene_file(project, index, kind)
    out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(out, samples, SAMPLE_RATE, subtype="PCM_16")
    data = _index(project, kind)
    data[str(index)] = {"tag": tag[:120], "seconds": round(len(samples) / SAMPLE_RATE, 2)}
    _save_index(project, data, kind)


def split_points(samples: np.ndarray, parts: int) -> list[int]:
    """Sample positions where one recording of the whole script is cut into `parts` pieces:
    the middles of the parts - 1 longest pauses, kept in time order."""
    if parts <= 1:
        return []
    frame = SAMPLE_RATE // 100
    quiet = _frame_db(samples, frame) <= SILENCE_DB
    runs: list[tuple[int, int]] = []  # (length in frames, start frame)
    start = None
    for i, q in enumerate(quiet):
        if q and start is None:
            start = i
        elif not q and start is not None:
            runs.append((i - start, start))
            start = None
    # Pauses touching the very start or end are not between two scenes.
    runs = [r for r in runs if r[1] > 0 and r[1] + r[0] < len(quiet)]
    if len(runs) < parts - 1:
        raise SuppliedAudioError(
            f"Found {len(runs) + 1} spoken parts but the script has {parts} scenes. "
            "Leave a clear pause of about a second between scenes, or record each scene on its own."
        )
    longest = sorted(runs, reverse=True)[: parts - 1]
    if min(length for length, _ in longest) < 25:  # 0.25 s: a breath, not a scene break
        raise SuppliedAudioError(
            "Some scene breaks are too short to find. Pause for about a second between scenes, "
            "or record each scene on its own."
        )
    return sorted((s + length // 2) * frame for length, s in longest)


def save_split(ffmpeg: str, project: Project, indexes: list[int], data: bytes, tags: list[str]) -> list[dict]:
    """One recording of the whole script, cut at its pauses into one piece per scene."""
    samples = decode(ffmpeg, data)
    cuts = [0, *split_points(samples, len(indexes)), len(samples)]
    pieces = [trim_edges(samples[a:b]) for a, b in zip(cuts, cuts[1:])]
    out = []
    for index, piece, tag in zip(indexes, pieces, tags):
        write_scene(project, index, piece, tag)
        out.append({"index": index, "seconds": round(len(piece) / SAMPLE_RATE, 2)})
    return out


def move_old_clones(project: Project) -> None:
    """Cloned readings used to be stored between the recordings. Give them their own folder."""
    data = _index(project)
    old = [k for k, row in data.items() if str(row.get("tag", "")).startswith(CLONE_TAG)]
    if not old:
        return
    clones = _index(project, CLONE)
    voice_dir(project, CLONE).mkdir(parents=True, exist_ok=True)
    for key in old:
        row, src = data.pop(key), scene_file(project, int(key))
        if key not in clones and src.exists():
            src.replace(scene_file(project, int(key), CLONE))
            clones[key] = row
        else:
            src.unlink(missing_ok=True)
    _save_index(project, clones, CLONE)
    _save_index(project, data)
    meta = project.meta
    if meta.get("voice_source") == "supplied" and not data:  # a render of it that goes on later
        _write_atomic(project.dir / PROJECT_FILE, json.dumps({**meta, "voice_source": "cloned"}, indent=2))


def listing(project: Project, kind: str = RECORDING) -> list[dict]:
    data = _index(project, kind)
    rows = []
    for key, row in sorted(data.items(), key=lambda kv: int(kv[0])):
        if scene_file(project, int(key), kind).exists():
            rows.append({"index": int(key), "tag": row.get("tag", ""), "seconds": row.get("seconds")})
    return rows


def remove(project: Project, index: int | None = None) -> None:
    data = _index(project)
    keys = list(data) if index is None else [str(index)]
    for key in keys:
        scene_file(project, int(key)).unlink(missing_ok=True)
        data.pop(key, None)
    _save_index(project, data)
