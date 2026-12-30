# vidforge

Turns an approved script into a finished narrated video, locally on Windows (CPU only).
Image generation is the only metered step, and one video a day fits inside Cloudflare's free allowance.

## Setup

Requirements: Python 3.11+, FFmpeg 6+ with libass on PATH (`winget install Gyan.FFmpeg`).

```bash
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
```

Kokoro voice model (about 340 MB, gitignored) into `models/kokoro/`:

```bash
curl -L -o models/kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx
curl -L -o models/kokoro/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin
```

Voice-cloning model (about 95 MB, gitignored) into `models/pocket-tts/`. It is
[Pocket TTS](https://huggingface.co/kyutai/pocket-tts) by Kyutai, licensed CC BY 4.0: free for
commercial use with credit, and never for copying a voice without that person's consent.

```bash
.venv\Scripts\python src/vidforge/clone_model.py models/pocket-tts
```

Copy `.env.example` to `.env` and set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
(or `MINIMAX_API_KEY` with `VF_IMAGE_PROVIDER=minimax_image01` for the fallback).

## Run it for the web app

```bash
.venv\Scripts\vf serve
```

This starts the local API on http://127.0.0.1:8765/api/v1 that the Vidzzora backend calls
(`ENGINE_MODE=http`). Every call needs the `X-VF-Token` header to match `VF_API_TOKEN` in
`.env`. One render runs at a time. The web app sends each script with its look and voice,
so a style preset made there needs no YAML file here.

Images: with no key set, pictures come from Pollinations (free, no account, one every few
seconds). Fill in both Cloudflare values in `.env` and Cloudflare is used instead.

Scripts can also set `"aspect": "portrait"` for a 1080x1920 video, and per scene
`"visual": "code"` with the code in `visual_source` (drawn locally), `"visual": "cover"`
with an https picture link, and `"timeline": {"date": "1957", "label": "..."}` for a date
marker in the corner.

## Check the machine

```bash
.venv\Scripts\vf doctor
.venv\Scripts\vf doctor --paid-image
```

## Make a video

```bash
.venv\Scripts\vf new money-stories "Why small savings grow faster than you expect"
```

Write `script.json` into `data/projects/<id>/` (a sample is in `tests/fixtures/sample_8_scenes/`), then:

```bash
.venv\Scripts\vf lint <id>
.venv\Scripts\vf approve <id>
.venv\Scripts\vf run <id> --fake
.venv\Scripts\vf run <id>
.venv\Scripts\vf cost <id>
```

`--fake` is a dry run that spends nothing. The finished video is `data/projects/<id>/final.mp4`,
with the automatic checks in `qa_report.json`. If a run is interrupted, run `vf run <id>` again:
it continues where it stopped and never requests a finished image twice.

At Gate 2 the run stops and writes `review.html`, a contact sheet of every scene. Regenerate weak
scenes, then accept:

```bash
.venv\Scripts\vf regen-image <id> <scene> [--prompt "..."]
.venv\Scripts\vf accept-images <id>
```

Only you approve scripts and mark sources as checked:

```bash
.venv\Scripts\vf check <id> --list
.venv\Scripts\vf check <id> c1 c2 c3
```

`vf check` marks only the ids you list, and only from an interactive terminal.

```bash
.venv\Scripts\vf status <id>
.venv\Scripts\vf estimate <id>
.venv\Scripts\vf clean <id>
```

### Music

Every brand ships with a quiet track from `music/` (three pieces by Tanner Helland, CC BY 4.0,
with a licence note and the credit line beside each file; the credit goes into
`upload/metadata.txt` for the video description). The bed is normalised to -18 LUFS, lowered by the
brand's `music.volume_db` (default -20, about 16 dB under the voice), ducked a little more while the
voice speaks, and the mix is normalised to -14 LUFS. To use your own track, put it at the path in the
brand profile with a `.txt` licence note beside it; an empty `track:` renders without music.

### Pictures, titles and camera moves

The `storybook` brand (the app's "Storybook (Ghibli style)" preset) is a flat 2D picture-book look:
clean black outlines, soft flat colours, simple characters, detailed scenery. Its style lead is kept
to one short sentence because the free image model loses the scene when the style list gets long.

Scene prompts are composed as `style_prefix` + the scene's prompt + the brand's `image.direction`
(camera, light and framing; cinematic by default) + `style_suffix`. Pollinations' free tier serves
about 1024x576 with a corner watermark whatever is asked for: the watermark strip is cut off before
the picture is fitted to 16:9, and every clip is lightly sharpened with a gentle colour lift. A scene's
optional `title` (1 to 4 words) is shown big in the middle of the frame for its first 3 seconds.

The storybook brand also sets `image.finish: storybook`: every picture the model returns is
finished by the engine (`render/finish.py`) before review, thumbnails and clips, so all three show
the same look. The finish keeps the drawing exactly as the model made it and only corrects what
the free models get wrong: a dim picture is lifted to daylight (next paragraph) and the colours
are made a little richer. Earlier recipes redrew the outlines and flattened the fills in the
engine; on the clean illustrations the storybook prompt gets back that smudged faces and walls
(checked on a real render, December 2026), so it was removed, and crispness is left to the
sharpener below. A 2% border is also trimmed from every picture, because the model likes to draw
a thin picture frame.

Three more things help the free model's pictures. Dim pictures are lifted first: when a picture's
mean brightness is under 46% a gamma curve brings the midtones up (never past that target, and never
by more than the `MIN_GAMMA` floor, so a night scene stays night). With `image.framing: faces-large`
(the storybook brand) a far shot of a person ("wide establishing shot", "aerial shot", "low angle
shot") becomes a medium shot with the face large, because at 1024x576 the free model draws a small
face as a smear; places without people keep their wide shots. And every picture the model returns
is kept next to the scene picture as `scene_001_original.png` (cleaned, at the model's own size):
when a finish changes, the pictures are finished again from those originals with no new request,
and `regen` archives them with the picture. A busy or rate-limited image service is waited out for
up to `image_patience_s` seconds (8 minutes) per picture instead of failing the run after a few tries.

### Optional sharpener

Brands with `image.upscale.enabled: true` (storybook, money-stories) sharpen each still with
Real-ESRGAN before pan and zoom. The usual way is the CPU model `models/realesr-animevideov3-x4.onnx`
(shipped; runs through onnxruntime, so it works inside Docker and needs no graphics driver, a few
seconds a picture). Without it, the GPU build below is used when installed; without either, the run
goes on with the plain pictures and says so. Download `realesrgan-ncnn-vulkan-20220424-windows.zip` from
https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0 and unzip it into
`data/tools/realesrgan/` (or set `VF_REALESRGAN`). `vf doctor` checks that it runs.

Thumbnails are sharpened with the same tool, chosen the same way (the CPU model first; the Windows `realesrgan-ncnn-vulkan.exe` only on Windows, never inside Docker). A sharpener that fails costs only the sharpening: the plain picture is used and the run goes on, so a thumbnail can never fail a finished video. Thumbnail pictures keep their `_original` too, so a changed finish is applied again without a new request.
