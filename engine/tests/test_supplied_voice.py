"""Narration the web app supplies: the user's own recording."""

from __future__ import annotations

import io
import json

import numpy as np
import pytest
import soundfile as sf

from tests.conftest import requires_ffmpeg
from tests.helpers import make_project, quiet
from vidforge import supplied_voice as sv
from vidforge.config import load_settings
from vidforge.project import PROJECT_FILE

SR = sv.SAMPLE_RATE


def tone(seconds: float, freq: float = 220.0, rate: int = SR) -> np.ndarray:
    t = np.arange(int(seconds * rate)) / rate
    return (0.3 * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def silence(seconds: float, rate: int = SR) -> np.ndarray:
    return np.zeros(int(seconds * rate), dtype=np.float32)


def wav_bytes(samples: np.ndarray, rate: int = SR) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, samples, rate, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def test_split_points_find_the_longest_pauses():
    # Three "scenes" with a short breath inside the first one.
    audio = np.concatenate([tone(1), silence(0.15), tone(1), silence(1.0), tone(2), silence(0.8), tone(1)])
    cuts = sv.split_points(audio, 3)
    assert len(cuts) == 2
    assert 2.15 * SR < cuts[0] < 3.15 * SR
    assert 5.15 * SR < cuts[1] < 5.95 * SR


def test_split_refuses_when_there_are_too_few_pauses():
    audio = np.concatenate([tone(1), silence(1.0), tone(1)])
    with pytest.raises(sv.SuppliedAudioError, match="2 spoken parts but the script has 3"):
        sv.split_points(audio, 3)


def test_trim_edges_keeps_a_short_breath():
    out = sv.trim_edges(np.concatenate([silence(2), tone(1), silence(3)]))
    assert 1.0 * SR < len(out) < 1.4 * SR
    with pytest.raises(sv.SuppliedAudioError, match="silent"):
        sv.trim_edges(silence(2))


@requires_ffmpeg
def test_supplied_audio_times_the_scenes(settings):
    from vidforge.pipeline.runner import make_context
    from vidforge.pipeline import voice
    from vidforge.timeline import load_timeline

    project = make_project(settings)
    meta = project.meta
    meta["voice_source"] = "supplied"
    (project.dir / PROJECT_FILE).write_text(json.dumps(meta), encoding="utf-8")
    ctx = make_context(settings, project.id, fake=True, log=quiet)
    scenes = [s.index for s in ctx.script.scenes]

    with pytest.raises(Exception, match="has no narration yet"):
        voice.run(ctx)

    # A recording at another sample rate, with silence around it, is converted and trimmed.
    for n, index in enumerate(scenes):
        seconds = sv.save_scene(settings.ffmpeg, project, index, wav_bytes(np.concatenate([silence(1, 44100), tone(1 + n * 0.5, rate=44100), silence(1, 44100)]), 44100), f"t{index}")
        assert abs(seconds - (1 + n * 0.5 + 2 * sv.EDGE_PAD_S)) < 0.05
    assert [r["tag"] for r in sv.listing(project)] == [f"t{i}" for i in scenes]

    voice.run(ctx)
    timings = load_timeline(project.dir)
    assert [round(t.audio_s, 1) for t in timings] == [round(1 + n * 0.5 + 2 * sv.EDGE_PAD_S, 1) for n in range(len(scenes))]

    sv.remove(project, scenes[0])
    assert [r["index"] for r in sv.listing(project)] == scenes[1:]


TOKEN = "test-token-123"
HEAD = {"X-VF-Token": TOKEN}


@requires_ffmpeg
def test_api_takes_recordings(home, monkeypatch):
    from fastapi.testclient import TestClient

    from vidforge.api import create_app

    monkeypatch.setenv("VF_API_TOKEN", TOKEN)
    app = create_app(load_settings(home), fake=True, start_worker=False)
    client = TestClient(app)
    pid = client.post("/api/v1/projects", json={"brand": "b", "topic": "t"}, headers=HEAD).json()["id"]
    base = f"/api/v1/projects/{pid}"

    whole = np.concatenate([tone(1), silence(1), tone(1.5), silence(1), tone(0.8)])
    r = client.post(f"{base}/voice/split?indexes=1,2,3&tags=a,b,c", content=wav_bytes(whole), headers=HEAD)
    assert r.status_code == 200, r.text
    assert [round(s["seconds"], 1) for s in r.json()["scenes"]] == [1.1, 1.7, 0.9]

    r = client.put(f"{base}/voice/2?tag=new", content=wav_bytes(tone(2)), headers=HEAD)
    assert r.json() == {"index": 2, "seconds": 2.0}
    listing = client.get(f"{base}/voice", headers=HEAD).json()["scenes"]
    assert [(s["index"], s["tag"]) for s in listing] == [(1, "a"), (2, "new"), (3, "c")]
    assert client.get(f"{base}/files/voice/2", headers=HEAD).headers["content-type"] == "audio/wav"

    bad = client.put(f"{base}/voice/1", content=b"not audio at all", headers=HEAD)
    assert bad.status_code == 422 and "could not be read" in bad.json()["error"]
    assert client.delete(f"{base}/voice/3", headers=HEAD).status_code == 200
    assert [s["index"] for s in client.get(f"{base}/voice", headers=HEAD).json()["scenes"]] == [1, 2]


def test_api_plays_a_narrator_sample(home, monkeypatch):
    from fastapi.testclient import TestClient

    from vidforge.api import create_app

    monkeypatch.setenv("VF_API_TOKEN", TOKEN)
    client = TestClient(create_app(load_settings(home), fake=True, start_worker=False))
    r = client.get("/api/v1/voices/bm_george/sample", headers=HEAD)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    assert client.get("/api/v1/voices/..%2Fx/sample", headers=HEAD).status_code == 404


@requires_ffmpeg
def test_a_playlist_dressed_up_as_audio_is_refused(settings):
    """A playlist makes FFmpeg open other files on the server, so it must never count as audio."""
    playlist = b"ffconcat version 1.0\nfile other.wav\n"
    with pytest.raises(sv.SuppliedAudioError, match="could not be read"):
        sv.decode(settings.ffmpeg, playlist)


@requires_ffmpeg
def test_a_small_file_with_hours_of_audio_is_refused(settings, monkeypatch):
    monkeypatch.setattr(sv, "MAX_RECORDING_S", 1.0)
    with pytest.raises(sv.SuppliedAudioError, match="longer than an hour"):
        sv.decode(settings.ffmpeg, wav_bytes(tone(4)))
