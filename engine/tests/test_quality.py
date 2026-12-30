"""Picture and sound quality: the watermark strip, shot direction, on-screen titles, the
finishing filters on every clip, and the shipped music."""

from __future__ import annotations

from PIL import Image

from vidforge.brands import CINEMATIC_DIRECTION, CaptionProfile, DEFAULT_MUSIC, load_brand
from vidforge.config import REPO_ROOT
from vidforge.providers.image.pollinations import EDGE_TRIM, LOGO_BAND, strip_logo
from vidforge.render.captions import Title, build_cues, render_ass
from vidforge.render.ffmpeg import FINISH_FILTERS, PAN_ZOOM, ZOOM_MAX, zoompan_filter
from vidforge.script import Script
from vidforge.timeline import build_timeline


def test_free_tier_pictures_lose_the_watermark_strip_and_the_frame_border():
    img = Image.new("RGB", (1024, 576), (10, 20, 30))
    side, top = round(1024 * EDGE_TRIM), round(576 * EDGE_TRIM)
    cut = strip_logo(img, stamped=True)
    assert cut.size == (1024 - 2 * side, 576 - top - round(576 * LOGO_BAND))
    # With a key there is no watermark, but the thin border still goes.
    assert strip_logo(img, stamped=False).size == (1024 - 2 * side, 576 - 2 * top)


def test_every_scene_prompt_carries_shot_direction(settings):
    from vidforge.pipeline import RunContext
    from vidforge.pipeline.images import DIAGRAM_HINT, plan
    from tests.helpers import make_project
    from vidforge.script import load_script

    project = make_project(settings)
    script = load_script(project.dir)
    script.scenes[1].visual = "diagram"
    brand = load_brand(settings, script.brand)
    ctx = RunContext(settings=settings, project=project, script=script, brand=brand, fake=True)
    prompts = {i: p for i, p, _ in plan(ctx)}
    # Each brand has its own direction now, so the styles don't all look alike.
    direction = brand.image.direction or CINEMATIC_DIRECTION
    assert direction != CINEMATIC_DIRECTION
    assert direction in prompts[1] and prompts[1].endswith(brand.image.style_suffix)
    assert DIAGRAM_HINT in prompts[2] and direction not in prompts[2]


def test_titles_are_big_short_and_inside_the_scene():
    timings = build_timeline([2.0, 6.0])
    cues = build_cues(["First scene.", "Second scene goes on a little longer than the first one did."], timings)
    titles = [Title(timings[0].start_s, timings[0].duration_s, "the betrayal"), Title(timings[1].start_s, timings[1].duration_s, "1613")]
    ass = render_ass(cues, CaptionProfile(), titles=titles)
    assert "Style: Title,Montserrat,122," in ass  # 64 * 1.9, centred (alignment 5)
    assert ",6,4,5,120,120,0,1" in ass
    # Scene 1 is about 2.35s long: the title ends 0.2s before the scene does. Scene 2 gets 3.2s.
    from vidforge.render.captions import _ass_time

    end1 = _ass_time(timings[0].duration_s - 0.2)
    assert f"Dialogue: 2,0:00:00.00,{end1},Title,,0,0,0,,{{\\fad(150,350)" in ass
    assert "THE BETRAYAL" in ass and "the betrayal" not in ass
    start2 = _ass_time(timings[1].start_s)
    assert f"Dialogue: 2,{start2},{_ass_time(timings[1].start_s + 3.2)},Title,,0,0,0,," in ass and "1613" in ass


def test_script_accepts_an_optional_title():
    from tests.helpers import FIXTURE
    import json

    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["scenes"][0]["title"] = "THE START"
    script = Script.model_validate(data)
    assert script.scenes[0].title == "THE START" and script.scenes[1].title is None


def test_clips_move_more_and_get_sharpened():
    assert ZOOM_MAX >= 1.15 and PAN_ZOOM > 1.0
    for motion in ("zoom_in", "zoom_out", "pan_left", "pan_right"):
        f = zoompan_filter(motion, 90)
        assert f.endswith(FINISH_FILTERS) and "unsharp" in f and "vignette" not in f


def test_shipped_music_has_a_licence_note(settings):
    track = REPO_ROOT / DEFAULT_MUSIC
    assert track.is_file()
    assert (track.with_suffix(".txt")).read_text(encoding="utf-8").startswith("Track:")
    for brand_id in ("story-time", "studio-default", "stickman-stories"):
        brand = load_brand(settings, brand_id)
        assert brand.music.track and (REPO_ROOT / brand.music.track).is_file()
        assert (REPO_ROOT / brand.music.track).with_suffix(".txt").is_file()


def test_pollinations_busy_answer_is_retried_after_the_wait_it_asks_for(tmp_path):
    import httpx
    from vidforge.providers.base import ProviderError
    from vidforge.providers.image.pollinations import PollinationsFlux

    body = '{"status":503,"success":false,"error":{"code":"SERVICE_UNAVAILABLE","message":"The Classic API is at its limit right now. Retry after 10s"}}'
    provider = PollinationsFlux(
        client=httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(503, text=body))),
        clock=lambda: 0.0, sleep=lambda s: None,
    )
    try:
        provider.generate("a", 1920, 1080, None, None, tmp_path / "a.png")
    except ProviderError as exc:
        assert exc.retryable and exc.retry_after == 12.0 and "busy" in str(exc)
    else:
        raise AssertionError("expected a retryable error")


def test_storybook_finish_keeps_the_drawing_and_brightens_it(tmp_path):
    import numpy as np
    from PIL import ImageDraw
    from vidforge.render.finish import FINISHES, apply_finish, storybook

    # A dim drawing: a dark ground with a clean-edged mid-tone square on it.
    img = Image.new("RGB", (640, 360), (40, 50, 60))
    ImageDraw.Draw(img).rectangle((200, 100, 440, 260), fill=(110, 90, 60))
    out = storybook(img)
    assert out.size == img.size
    before, after = np.asarray(img, dtype=int), np.asarray(out, dtype=int)
    # Brighter everywhere ...
    assert after.mean() > before.mean() + 20
    # ... and nothing drawn on: the picture is still two flat fills, and the edge between them
    # is a clean step with no dark line along it.
    assert len(np.unique(after.reshape(-1, 3), axis=0)) == 2
    fills = min(after[300, 60].sum(), after[180, 320].sum())
    assert after[96:105, 320].sum(axis=1).min() >= fills
    path = tmp_path / "p.png"
    img.save(path)
    apply_finish(path, "none")
    assert Image.open(path).tobytes() == img.tobytes()
    apply_finish(path, "storybook")
    assert Image.open(path).tobytes() != img.tobytes()
    assert "storybook" in FINISHES


def test_finish_is_part_of_the_image_cache_key(settings):
    from tests.helpers import make_project
    from vidforge.pipeline import RunContext
    from vidforge.pipeline.images import plan
    from vidforge.script import load_script

    project = make_project(settings)
    script = load_script(project.dir)
    brand = load_brand(settings, script.brand)
    ctx = RunContext(settings=settings, project=project, script=script, brand=brand, fake=True)
    plain = {i: k for i, _, k in plan(ctx)}
    brand.image.finish = "storybook"
    inked = {i: k for i, _, k in plan(ctx)}
    assert all(plain[i] != inked[i] for i in plain)


def test_brand_rejects_an_unknown_finish():
    import pytest
    from pydantic import ValidationError
    from vidforge.brands import ImageProfile

    assert ImageProfile(style_prefix="x", finish="storybook").finish == "storybook"
    with pytest.raises(ValidationError):
        ImageProfile(style_prefix="x", finish="sketch")


def test_upscaler_sharpens_the_finished_picture_when_a_finish_is_on(settings):
    from tests.helpers import make_project
    from vidforge.pipeline import RunContext
    from vidforge.pipeline.upscale import source_image
    from vidforge.script import load_script

    project = make_project(settings)
    script = load_script(project.dir)
    brand = load_brand(settings, script.brand)
    ctx = RunContext(settings=settings, project=project, script=script, brand=brand, fake=True)
    image = ctx.project.image(1)
    image.parent.mkdir(parents=True, exist_ok=True)
    original = image.with_name(f"{image.stem}_original.jpg")
    image.write_bytes(b"x")
    original.write_bytes(b"y")
    brand.image.finish = "none"
    assert source_image(ctx, 1) == original  # the model's own picture, before the 1080p resize
    brand.image.finish = "storybook"
    assert source_image(ctx, 1) == image  # the finished picture, lifted and coloured


def test_dim_pictures_are_lifted_before_the_finish():
    from vidforge.render.finish import MIN_GAMMA, TARGET_LUMA, lift
    import numpy as np

    rng = np.random.default_rng(4)
    dark = Image.fromarray((rng.random((90, 160, 3)) * 110).astype("uint8"), "RGB")
    lifted = lift(dark)
    before = np.asarray(dark.convert("L"), dtype=float).mean() / 255
    after = np.asarray(lifted.convert("L"), dtype=float).mean() / 255
    assert before < 0.3 and after > before + 0.1
    assert after <= TARGET_LUMA + 0.05
    # Black stays black and white stays white: only the midtones move.
    assert lift(Image.new("RGB", (8, 8), (0, 0, 0))).getpixel((0, 0)) == (0, 0, 0)
    # A night scene is lifted only so far.
    night = Image.new("RGB", (40, 40), (12, 12, 18))
    assert max(lift(night).getpixel((0, 0))) < 255 * (18 / 255) ** MIN_GAMMA + 2
    # A bright picture is left alone.
    bright = Image.new("RGB", (40, 40), (200, 190, 150))
    assert lift(bright) is bright


def test_far_shots_of_people_become_medium_shots():
    from vidforge.brands import frame_for_faces

    wide = "Wide establishing shot, an eight-year-old girl skips after a butterfly, a sunlit forest edge, golden hour."
    framed = frame_for_faces(wide)
    assert framed == "Medium shot, an eight-year-old girl skips after a butterfly, a sunlit forest edge, golden hour."
    # Camera angles are not distances: a low angle stays a low angle.
    low = "Low angle shot, the old shepherd looks up at the storm, cold light."
    assert frame_for_faces(low) == low
    # Places keep their wide shots, and close shots of people are left alone.
    valley = "Aerial shot, a stone village in a green valley at dawn, mist in the fields."
    assert frame_for_faces(valley) == valley
    close = "Close-up, the girl's face lit by candlelight, warm and calm."
    assert frame_for_faces(close) == close
    # A pronoun alone is not a person, a group keeps its wide shot, and "full body" is kept.
    mills = "Wide establishing shot, three windmills turn above their village at sunset."
    assert frame_for_faces(mills) == mills
    crowd = "Wide shot, villagers cheer around the stone well, warm evening light."
    assert frame_for_faces(crowd) == crowd
    running = "Wide shot, full body, a girl runs up the stone steps of the village, noon sun."
    assert frame_for_faces(running) == running


def test_compose_keeps_the_scene_inside_the_token_budget(settings):
    from vidforge.brands import compose_image_prompt, estimate_tokens

    brand = load_brand(settings, "storybook")
    scene = "a girl with two dark braids and round glasses sits on a stone doorstep hugging her knees"
    roomy = compose_image_prompt(brand, scene, "detailed background", token_budget=75)
    assert roomy.startswith(brand.image.style_prefix.strip()) and scene in roomy and "detailed background" in roomy
    long_scene = scene + ", " + ", ".join(["a cobblestone alley with terracotta roofs and ivy"] * 4)
    tight = compose_image_prompt(brand, long_scene, "detailed background", token_budget=75)
    assert long_scene in tight  # the scene always goes in whole
    assert "detailed background" not in tight and "no text" not in tight  # extras that no longer fit are left out
    # Without a budget (FLUX-class providers) everything is sent, as before.
    full = compose_image_prompt(brand, long_scene, "detailed background")
    assert "detailed background" in full and "no text" in full
    assert estimate_tokens("hand-painted storybook illustration, soft gouache") in range(6, 12)


def test_storybook_brand_frames_for_faces(settings):
    from vidforge.brands import compose_image_prompt

    brand = load_brand(settings, "storybook")
    assert brand.image.framing == "faces-large"
    out = compose_image_prompt(brand, "Aerial shot, a boy runs along the river bank, noon.")
    assert "Medium shot, a boy runs" in out and "Aerial shot" not in out and "noon, " in out
    other = load_brand(settings, "story-time")
    assert other.image.framing == "free"
    assert "Aerial shot, a boy runs" in compose_image_prompt(other, "Aerial shot, a boy runs along the river bank, noon.")


def test_night_scenes_are_lifted_less():
    import numpy as np
    from vidforge.render.finish import is_low_light, storybook

    assert is_low_light("a small bedroom by candlelight") and is_low_light("hillside at dusk")
    assert not is_low_light("bright morning sun over the village")
    dim = Image.new("RGB", (64, 36), (40, 45, 50))
    day = np.asarray(storybook(dim), dtype=float).mean()
    night = np.asarray(storybook(dim, low_light=True), dtype=float).mean()
    assert night < day and night > np.asarray(dim, dtype=float).mean()


def test_long_image_prompts_get_a_warning():
    import json

    from tests.helpers import FIXTURE
    from vidforge.lint import WARNING, check_prompt_length
    from vidforge.script import Script

    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    script = Script.model_validate(data)
    assert check_prompt_length(script) == []
    data["scenes"][0]["image_prompt"] = ", ".join(["a terracotta-roofed hillside village with three windmills"] * 6)
    issues = check_prompt_length(Script.model_validate(data))
    assert [i.scene for i in issues] == [data["scenes"][0]["index"]] and issues[0].severity == WARNING


def test_stickman_prompts_split_into_the_place_and_the_figures():
    from vidforge.render.stickman import count_for, figure_height, pose_for, split_prompt

    place, figures = split_prompt("medium shot, a black stickman sitting on a park bench, feeding pigeons, a lake, morning sun")
    assert place == "a park bench, feeding pigeons, a lake, morning sun"
    assert figures == "medium shot, a black stickman sitting on a park bench"
    place, figures = split_prompt("full body shot, a black stickman sitting on a park bench feeding pigeons, a lake")
    assert place == "a park bench, pigeons, a lake"
    assert split_prompt("two stickmen running for the bus")[0] == "the bus"
    assert split_prompt("a stickman floating upside down above a cartoon bed")[0] == "a cartoon bed"
    assert split_prompt("wide shot, a castle on a hill, dusk") == ("wide shot, a castle on a hill, dusk", "")
    assert pose_for("a black stickman sitting on a bench") == "sit"
    assert pose_for("a stickman running for the bus") == "run"
    assert pose_for("a stickman floating upside down above a bed") == "float"
    assert pose_for("a stickman") == "stand"
    assert count_for("a black stickman") == 1 and count_for("two black stickmen") == 2
    assert count_for("stick figures") == 2 and count_for("a crowd of stickmen") == 3
    assert figure_height("close-up, a stickman") > figure_height("a stickman") > figure_height("wide shot, a stickman")


def test_stickman_brand_asks_only_for_the_place_and_draws_the_figure(settings, tmp_path):
    from tests.helpers import make_project
    from vidforge.brands import compose_image_prompt
    from vidforge.pipeline import RunContext
    from vidforge.pipeline.images import plan, scene_figures
    from vidforge.render.finish import apply_finish
    from vidforge.script import load_script

    # The shipped brand lets the model draw the figures now; engine-drawn ones stay an option.
    assert load_brand(settings, "stickman-stories").image.characters == "model"
    shipped = load_brand(settings, "stickman-stories")
    brand = shipped.model_copy(update={"image": shipped.image.model_copy(update={
        "characters": "stickman", "style_prefix": "flat 2D cartoon background art"})})
    prompt = compose_image_prompt(brand, "medium shot, a black stickman waving, a sunny beach, morning sun")
    assert "stickman" not in prompt.split("background art", 1)[1] and "a sunny beach" in prompt

    # The engine draws black lines on a plain picture, even with no finish.
    path = tmp_path / "scene.png"
    Image.new("RGB", (640, 360), (120, 200, 255)).save(path)
    apply_finish(path, "none", prompt, "a black stickman waving")
    with Image.open(path) as img:
        dark = sum(1 for p in img.convert("L").getdata() if p < 60)
    assert dark > 500
    Image.new("RGB", (640, 360), (120, 200, 255)).save(path)
    apply_finish(path, "none", prompt, "")
    with Image.open(path) as img:
        assert img.getextrema() == ((120, 120), (200, 200), (255, 255))

    # The figures are part of the cache key, so changing what the stickman does redraws it.
    project = make_project(settings, brand="stickman-stories")
    script = load_script(project.dir)
    script.scenes[0].image_prompt = "a black stickman running, a city street"
    ctx = RunContext(settings=settings, project=project, script=script, brand=brand, fake=True)
    first = dict((i, k) for i, _, k in plan(ctx))
    assert scene_figures(ctx, script.scenes[0].index) == "a black stickman running"
    assert all("stickman" not in p for _, p, _ in plan(ctx))
    script.scenes[0].image_prompt = "a black stickman sitting, a city street"
    second = dict((i, k) for i, _, k in plan(ctx))
    assert first[script.scenes[0].index] != second[script.scenes[0].index]


def test_bounce_titles_drop_in_word_by_word_and_fit_the_frame():
    from vidforge.brands import CaptionProfile
    from vidforge.render.captions import Title, render_ass

    ass = render_ass([], CaptionProfile(title_style="bounce"), (1080, 1920), titles=[Title(1.0, 4.0, "red alert brain")])
    line = next(l for l in ass.splitlines() if l.startswith("Dialogue: 2"))
    assert "RED" in line and "\\an8" in line and line.count("\\alpha&HFF&\\fscx30") == 3
    assert "\\t(140,310," in line and "\\t(280,450," in line  # each word lands after the one before
    long = render_ass([], CaptionProfile(title_style="bounce"), (1080, 1920),
                      titles=[Title(0, 4, "the brain spoils every punchline")])
    size = int(long.split("\\fs", 1)[1].split("\\", 1)[0])
    assert size * 0.75 * len("the brain spoils every punchline") <= 1080
    assert "\\an8" not in render_ass([], CaptionProfile(), (1080, 1920), titles=[Title(0, 4, "x")])
