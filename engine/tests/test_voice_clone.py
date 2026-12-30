"""The user's own voice, copied from a recording and spoken by the engine."""

from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np
import pytest

from tests.conftest import requires_ffmpeg
from tests.helpers import make_project, quiet
from tests.test_supplied_voice import HEAD, SR, TOKEN, silence, tone, wav_bytes
from vidforge import supplied_voice as sv
from vidforge import voice_clone as vc
from vidforge.config import REPO_ROOT, load_settings
from vidforge.pipeline import voice
from vidforge.pipeline.runner import make_context
from vidforge.project import PROJECT_FILE
from vidforge.supplied_voice import SuppliedAudioError
from vidforge.timeline import load_timeline

VOICE = "0b7e6a52-5d0e-4a51-9f6e-0c5f4d1f2a33"


@requires_ffmpeg
def test_a_recording_is_trimmed_cut_and_checked(settings):
    with pytest.raises(SuppliedAudioError, match="too short"):
        vc.save_voice(settings, VOICE, wav_bytes(np.concatenate([silence(10), tone(3), silence(10)])))
    assert not vc.voice_file(settings, VOICE).exists()
    assert vc.save_voice(settings, VOICE, wav_bytes(tone(50))) == vc.MAX_SAMPLE_S
    vc.delete_voice(settings, VOICE)
    assert not vc.voice_file(settings, VOICE).exists()
    vc.delete_voice(settings, VOICE)  # already gone is fine


@pytest.mark.parametrize("bad", ["../../etc/passwd", "..", "a", "voice/../../x-long-enough", "UPPERCASE-voice"])
def test_a_voice_id_can_never_name_another_file(settings, bad):
    with pytest.raises(vc.NoSuchVoice):
        vc.voice_file(settings, bad)


@requires_ffmpeg
def test_a_bad_reading_is_made_again(settings, monkeypatch):
    vc.save_voice(settings, VOICE, wav_bytes(tone(12)))
    text = "ten words that take about four seconds to read aloud"
    readings = [tone(0.4), tone(60), tone(4)]

    class Cloner:
        def speak(self, _text, _recording):
            return readings.pop(0)

    monkeypatch.setattr(vc, "get_cloner", lambda *_a, **_k: Cloner())
    assert 3.9 * SR < len(vc.read_aloud(settings, VOICE, text)) < 4.3 * SR
    readings[:] = [tone(0.4)] * 3
    with pytest.raises(SuppliedAudioError, match="could not read this scene"):
        vc.read_aloud(settings, VOICE, text)


@requires_ffmpeg
def test_api_clones_reads_and_deletes(home, monkeypatch):
    from fastapi.testclient import TestClient

    from vidforge.api import create_app

    monkeypatch.setenv("VF_API_TOKEN", TOKEN)
    client = TestClient(create_app(load_settings(home), fake=True, start_worker=False))
    pid = client.post("/api/v1/projects", json={"brand": "b", "topic": "t"}, headers=HEAD).json()["id"]
    clone, speak = f"/api/v1/clones/{VOICE}", f"/api/v1/projects/{pid}/voice/2/speak"
    body = {"voice_id": VOICE, "text": "Five words are read here.", "tag": "cln-1"}

    assert client.put(clone, content=wav_bytes(tone(12))).status_code == 401
    assert client.post(speak, json=body, headers=HEAD).status_code == 404  # no such voice yet
    assert client.put(clone, content=wav_bytes(tone(12)), headers=HEAD).json() == {"seconds": 12.0}
    assert client.get(f"{clone}/sample", headers=HEAD).headers["content-type"] == "audio/wav"
    r = client.post(speak, json=body, headers=HEAD)
    assert r.status_code == 200 and 1.9 < r.json()["seconds"] < 2.3
    # The same scene can have the user's own recording too: neither shows among, or replaces, the other.
    voice = f"/api/v1/projects/{pid}/voice"
    assert client.get(voice, headers=HEAD).json()["scenes"] == []
    client.put(f"{voice}/2?tag=rec-1", content=wav_bytes(tone(5)), headers=HEAD)
    assert [s["tag"] for s in client.get(voice, headers=HEAD).json()["scenes"]] == ["rec-1"]
    assert [s["tag"] for s in client.get(f"{voice}?kind=clone", headers=HEAD).json()["scenes"]] == ["cln-1"]
    files = f"/api/v1/projects/{pid}/files/voice/2"
    assert client.get(files, headers=HEAD).content != client.get(f"{files}?kind=clone", headers=HEAD).content
    assert client.get(f"{voice}?kind=../x", headers=HEAD).status_code == 422
    assert client.delete(clone, headers=HEAD).status_code == 204
    assert client.get(f"{clone}/sample", headers=HEAD).status_code == 404


def test_clones_stored_between_the_recordings_get_their_own_folder(settings):
    project = make_project(settings)
    (project.dir / PROJECT_FILE).write_text(json.dumps({**project.meta, "voice_source": "supplied"}), encoding="utf-8")
    sv.write_scene(project, 1, tone(1), "cln-a")
    sv.write_scene(project, 2, tone(2), "rec-b")
    sv.move_old_clones(project)
    sv.move_old_clones(project)  # a second time changes nothing
    assert [(r["index"], r["tag"]) for r in sv.listing(project)] == [(2, "rec-b")]
    assert [(r["index"], r["tag"]) for r in sv.listing(project, sv.CLONE)] == [(1, "cln-a")]
    assert project.meta["voice_source"] == "supplied"

    sv.write_scene(project, 2, tone(2), "cln-b")  # now every scene is a clone, so its render uses the clones
    sv.move_old_clones(project)
    assert project.meta["voice_source"] == "cloned"
    assert [r["index"] for r in sv.listing(project, sv.CLONE)] == [1, 2]


@requires_ffmpeg
def test_a_render_uses_the_chosen_voice(settings):
    project = make_project(settings)
    ctx = make_context(settings, project.id, fake=True, log=quiet)
    for s in ctx.script.scenes:
        sv.write_scene(project, s.index, tone(1), "rec")
        sv.write_scene(project, s.index, tone(2), "cln-x", sv.CLONE)
    for source, seconds in (("supplied", 1.0), ("cloned", 2.0), ("supplied", 1.0)):
        (project.dir / PROJECT_FILE).write_text(json.dumps({**project.meta, "voice_source": source}), encoding="utf-8")
        voice.run(ctx)
        assert {round(t.audio_s, 1) for t in load_timeline(project.dir)} == {seconds}


@requires_ffmpeg
def test_without_the_model_the_user_is_told(settings):
    vc.save_voice(settings, VOICE, wav_bytes(tone(12)))
    with pytest.raises(vc.CloneUnavailable, match="not installed"):
        vc.read_aloud(settings, VOICE, "Some words to read.")


@pytest.mark.live
@requires_ffmpeg
def test_the_real_model_reads_every_word(settings):
    """Needs the model, and CLONE_TEST_VOICE: a WAV of somebody speaking for 10 seconds or more."""
    recording = os.environ.get("CLONE_TEST_VOICE")
    model = REPO_ROOT / "models" / "pocket-tts"
    if not recording or not vc.is_installed(model):
        pytest.skip("set CLONE_TEST_VOICE and download the model first")
    settings.clone_model_dir = model
    vc.save_voice(settings, VOICE, Path(recording).read_bytes())
    samples = vc.read_aloud(settings, VOICE, vc.SAMPLE_TEXT)
    assert 3 < len(samples) / SR < 12
