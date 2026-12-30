"""Stage 8. Join the clips, mix narration and music, burn in captions and encode final.mp4.

Audio: the music (every brand ships with a quiet track) is looped to length, normalised,
lowered to the brand's volume and ducked under the narration with sidechaincompress. The mix is normalised to -14 LUFS
with a two-pass loudnorm, so the measured result lands inside QA's -15 to -13 window.
Video and audio both fade in and out over half a second. Cuts between scenes stay hard.
"""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

from vidforge.config import FPS, REPO_ROOT
from vidforge.pipeline import PipelineError, RunContext
from vidforge.pipeline.captions import CAPTIONS_FILE, FONTS_DIR
from vidforge.pipeline.clips import resolve_encoder
from vidforge.pipeline.voice import NARRATION_FILE
from vidforge.project import content_hash, file_hash
from vidforge.render import ffmpeg as ff
from vidforge.timeline import load_timeline

FINAL_FILE = "final.mp4"
CONCAT_FILE = "clips.txt"
MUSIC_DIR = "music"
ASSEMBLE_RECIPE = 4  # bump when filters or encode settings change

TARGET_LUFS = -14.0
TRUE_PEAK = -1.5
LOUDNESS_RANGE = 11.0
FADE_S = 0.5
# The music bed is normalised to a known level first, so any track (quiet piano or a loud
# mix) sits at the brand's volume_db under the voice; then it dips a little more while
# the voice speaks and comes back in the pauses.
BED_LUFS = -18.0
DUCK = "threshold=0.03:ratio=4:attack=60:release=800"


def music_source(ctx: RunContext) -> Path | None:
    """The brand's music file, or None. A configured but missing file is reported, not fatal:
    music is optional and owner-supplied."""
    track = ctx.brand.music.track
    if not track:
        return None
    for base in (ctx.settings.home, REPO_ROOT):
        path = base / track
        if path.is_file():
            return path
    ctx.log(f"  assemble: music {track} not found; rendering without music")
    return None


def mix_chain(narration: int, music: int | None, volume_db: float) -> str:
    """filter_complex text ending in [mix], for the given input indexes."""
    voice = f"[{narration}:a]aresample=48000,aformat=channel_layouts=stereo"
    if music is None:
        return f"{voice}[mix]"
    return (
        f"{voice},asplit=2[voice][key];"
        f"[{music}:a]aresample=48000,aformat=channel_layouts=stereo,"
        f"loudnorm=I={BED_LUFS}:TP=-2:LRA=7,volume={volume_db}dB[bed];"
        f"[bed][key]sidechaincompress={DUCK}[ducked];"
        f"[voice][ducked]amix=inputs=2:duration=first:normalize=0[mix]"
    )


def music_inputs(music_rel: str | None) -> list[str]:
    return ["-stream_loop", "-1", "-i", music_rel] if music_rel else []


def measure(ctx: RunContext, music_rel: str | None, duration: float) -> dict | None:
    """First loudnorm pass over the audio mix only. None if the mix is silent."""
    chain = mix_chain(0, 1 if music_rel else None, ctx.brand.music.volume_db)
    stderr = ff.run(
        ctx.settings.ffmpeg,
        [
            "-i", NARRATION_FILE, *music_inputs(music_rel),
            "-filter_complex",
            f"{chain};[mix]loudnorm=I={TARGET_LUFS}:TP={TRUE_PEAK}:LRA={LOUDNESS_RANGE}:print_format=json[a]",
            "-map", "[a]", "-t", f"{duration:.3f}", "-f", "null", "-",
        ],
        cwd=ctx.project.dir,
    )
    found = re.findall(r"\{[^{}]*\"input_i\"[^{}]*\}", stderr)
    if not found:
        raise PipelineError("loudnorm did not report a measurement")
    data = json.loads(found[-1])
    try:
        if float(data["input_i"]) < -70:
            return None
    except ValueError:  # "-inf"
        return None
    return data


def loudnorm_filter(m: dict | None) -> str:
    if m is None:
        return "anull"  # silence cannot be normalised; QA reports it
    return (
        f"loudnorm=I={TARGET_LUFS}:TP={TRUE_PEAK}:LRA={LOUDNESS_RANGE}"
        f":measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
        f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
    )


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    pdir = ctx.project.dir
    clips = [ctx.project.clip(s.index) for s in ctx.script.scenes]
    inputs = [*clips, pdir / NARRATION_FILE, pdir / CAPTIONS_FILE]
    missing = [ctx.project.rel(p) for p in inputs if not p.exists()]
    if missing:
        raise PipelineError(f"cannot assemble, missing: {', '.join(missing)}")

    # FFmpeg works inside the project folder with relative paths, so the music travels with it.
    music = music_source(ctx)
    music_rel = None
    if music is not None:
        local = pdir / MUSIC_DIR / music.name
        if not local.exists() or local.stat().st_size != music.stat().st_size:
            local.parent.mkdir(exist_ok=True)
            shutil.copy2(music, local)
        music_rel = ctx.project.rel(local)
        inputs.append(local)

    encoder = resolve_encoder(ctx)
    final = pdir / FINAL_FILE
    key = content_hash(
        "final", ASSEMBLE_RECIPE, encoder, ctx.brand.music.volume_db, *(file_hash(p) for p in inputs)
    )
    if ctx.cache.is_fresh(final, key):
        ctx.log("  assemble: final.mp4 is up to date")
        return

    duration = sum(t.frames for t in load_timeline(pdir)) / FPS
    fade_out = max(0.0, duration - FADE_S)
    m = measure(ctx, music_rel, duration)
    if m is None:
        ctx.log("  assemble: the audio is silent, so it was not loudness-normalised")

    (pdir / CONCAT_FILE).write_text("".join(f"file '{ctx.project.rel(c)}'\n" for c in clips), encoding="utf-8")
    chain = mix_chain(1, 2 if music_rel else None, ctx.brand.music.volume_db)
    graph = (
        f"[0:v]ass={CAPTIONS_FILE}:fontsdir={FONTS_DIR},"
        f"fade=t=in:st=0:d={FADE_S},fade=t=out:st={fade_out:.3f}:d={FADE_S}[v];"
        f"{chain};"
        f"[mix]{loudnorm_filter(m)},aresample=48000,"
        f"afade=t=in:st=0:d={FADE_S},afade=t=out:st={fade_out:.3f}:d={FADE_S}[a]"
    )
    ff.run(
        ctx.settings.ffmpeg,
        [
            "-f", "concat", "-safe", "0", "-i", CONCAT_FILE,
            "-i", NARRATION_FILE, *music_inputs(music_rel),
            "-filter_complex", graph,
            "-map", "[v]", "-map", "[a]", "-t", f"{duration:.3f}",
            *ff.video_encode_args(encoder, "final"),
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-movflags", "+faststart",
            FINAL_FILE,
        ],
        cwd=pdir,
    )
    ctx.cache.mark(final, key)
    info = ff.probe_media(ctx.settings.ffmpeg, final)
    extras = f", music {music.name} ducked" if music_rel else ", no music"
    ctx.log(f"  assemble: final.mp4 {info.duration_s:.2f}s, {info.width}x{info.height}{extras}")
