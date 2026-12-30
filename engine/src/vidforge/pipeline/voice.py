"""Stage 3. One WAV per scene, then narration.wav and the frame-accurate timeline."""

from __future__ import annotations

import shutil

import numpy as np
import soundfile as sf

from vidforge.config import SCENE_PAUSE_S
from vidforge.pipeline import PipelineError, RunContext
from vidforge.project import content_hash, file_hash
from vidforge.providers import get_tts
from vidforge.timeline import build_timeline, save_timeline

NARRATION_FILE = "narration.wav"


def _use_supplied(ctx: RunContext, kind: str) -> int:
    """Copy the narration the user supplied (their own recording, or a copy of their voice)
    into place. Returns how many scene files changed."""
    from vidforge.supplied_voice import scene_file

    missing = [s.index for s in ctx.script.scenes if not scene_file(ctx.project, s.index, kind).exists()]
    if missing:
        listed = ", ".join(str(i) for i in missing[:8])
        raise PipelineError(f"scene {listed} has no narration yet. Add the audio for every scene, then render again")
    made = 0
    for scene in ctx.script.scenes:
        src, out = scene_file(ctx.project, scene.index, kind), ctx.project.audio(scene.index)
        key = content_hash("audio", "supplied", file_hash(src))
        if not ctx.cache.is_fresh(out, key):
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, out)
            ctx.cache.mark(out, key)
            made += 1
        ctx.scene_state(scene.index, narration_hash=key, audio_path=ctx.project.rel(out))
    return made


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    kind = {"supplied": "recording", "cloned": "clone"}.get(ctx.project.meta.get("voice_source"))
    if kind:
        made = _use_supplied(ctx, kind)
    else:
        made = _synthesize(ctx)
    _join(ctx, made)


def _synthesize(ctx: RunContext) -> int:
    voice = ctx.brand.voice
    provider_name = "fake_tts" if ctx.fake else voice.provider
    tts = get_tts(provider_name, ctx.settings)

    made = 0
    for scene in ctx.script.scenes:
        out = ctx.project.audio(scene.index)
        key = content_hash("audio", provider_name, scene.narration, voice.voice_id, ctx.voice_speed)
        if ctx.cache.is_fresh(out, key):
            ctx.scene_state(scene.index, narration_hash=key, audio_path=ctx.project.rel(out))
            continue
        tts.synthesize(scene.narration, voice.voice_id, ctx.voice_speed, out)
        ctx.cache.mark(out, key)
        ctx.scene_state(scene.index, narration_hash=key, audio_path=ctx.project.rel(out))
        made += 1
        ctx.log(f"  voice: scene {scene.index}/{len(ctx.script.scenes)}")
    return made


def _join(ctx: RunContext, made: int) -> None:
    # Join the scene audio with a pause after each. Cheap, so always rebuilt.
    parts, durations, rate = [], [], None
    for scene in ctx.script.scenes:
        samples, sr = sf.read(ctx.project.audio(scene.index), dtype="float32", always_2d=False)
        if samples.ndim > 1:
            samples = samples.mean(axis=1)
        if rate is None:
            rate = sr
        elif sr != rate:
            raise PipelineError(f"scene {scene.index} audio is {sr} Hz but earlier scenes are {rate} Hz")
        durations.append(len(samples) / sr)
        parts += [samples, np.zeros(round(SCENE_PAUSE_S * sr), dtype=np.float32)]
    sf.write(ctx.project.dir / NARRATION_FILE, np.concatenate(parts), rate, subtype="PCM_16")

    timings = build_timeline(durations)
    save_timeline(ctx.project.dir, timings)
    for t in timings:
        ctx.scene_state(t.index, duration_s=round(t.duration_s, 4))
    total = sum(t.frames for t in timings) / 30
    ctx.log(f"  voice: {made} new, {len(durations) - made} cached; narration {total:.1f}s")
