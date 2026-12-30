"""Code-drawn videos (brand image.renderer: slides): no image model, every scene an animated
slide timed to its narration. Free; the end-to-end test needs FFmpeg."""

from __future__ import annotations

import json

import pytest
from PIL import Image

from tests.conftest import requires_ffmpeg
from tests.helpers import FIXTURE, make_project, quiet, run_to_end
from vidforge.brands import load_brand
from vidforge.config import FPS, REPO_ROOT
from vidforge.pipeline import images
from vidforge.pipeline.runner import make_context
from vidforge.render import ffmpeg as ff
from vidforge.render import slides as sl

FONTS = REPO_ROOT / "fonts"
BUBBLE = {"kind": "sort", "algorithm": "bubble", "values": [5, 1, 4, 2, 8]}


def code_script() -> dict:
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["brand"] = "code-explainers"
    data["topic"] = "How bubble sort works"
    specs = [
        ("title", {"kind": "title", "text": "Bubble sort", "subtitle": "Sorting by swapping neighbours"}),
        ("code", {"kind": "code", "code": "for i in range(n):\n    for j in range(n - i - 1):\n        if a[j] > a[j + 1]:\n"
                                         "            a[j], a[j + 1] = a[j + 1], a[j]",
                  "steps": [{"lines": [1], "cue": "the outer loop"}, {"lines": "3-4", "cue": "bigger"}]}),
        ("diagram", BUBBLE),
        ("diagram", {"kind": "flow", "nodes": ["Compare", "Swap", "Repeat"]}),
    ]
    for scene, (visual, spec) in zip(data["scenes"], specs * 2, strict=False):
        scene["visual"] = "code" if visual == "code" else "diagram" if visual == "diagram" else "ai_image"
        scene["visual_source"] = json.dumps(spec)
    return data


# ---------------------------------------------------------------- the renderer on its own


def test_parse_spec_reads_json_plain_code_and_arrows():
    assert sl.parse_spec("diagram", json.dumps(BUBBLE))["kind"] == "sort"
    assert sl.parse_spec("code", "x = 1\nprint(x)") == {"kind": "code", "code": "x = 1\nprint(x)", "title": None}
    assert sl.parse_spec("diagram", "Client -> Server -> DB")["nodes"] == ["Client", "Server", "DB"]
    assert sl.parse_spec("ai_image", None, "THE BASE CASE")["kind"] == "title"
    # Broken JSON never breaks a render: it falls back to a title slide.
    assert sl.parse_spec("diagram", "{not json", "Hi")["kind"] == "title"


def test_bubble_sort_events_end_sorted():
    slide = sl.build_slide(dict(BUBBLE), (1920, 1080), FONTS, "Watch the big numbers bubble up.", 8.0, 8.4)
    last = slide.states[-1]
    assert [last.labels[i] for i in last.order] == ["1", "2", "4", "5", "8"]
    assert last.done == frozenset(range(5))
    assert {e["op"] for e in slide.events} >= {"compare", "swap", "mark", "done"}
    # Every event points at a line of the built-in code shown beside the boxes.
    assert all(1 <= e["line"] <= len(slide.code_lines) for e in slide.events)


@pytest.mark.parametrize("alg", ["selection", "insertion"])
def test_other_sorts_end_sorted(alg):
    slide = sl.build_slide({"kind": "sort", "algorithm": alg, "values": [4, 3, 9, 1]}, (1920, 1080), FONTS, "x", 6, 6.4)
    last = slide.states[-1]
    assert [last.labels[i] for i in last.order] == ["1", "3", "4", "9"]


def test_binary_search_finds_the_target():
    spec = {"kind": "search", "values": [9, 1, 4, 7, 12, 15], "target": 12}
    slide = sl.build_slide(spec, (1920, 1080), FONTS, "x", 6, 6.4)
    last = slide.states[-1]
    assert last.labels[last.order[last.found]] == "12"


def test_passes_split_a_sort_across_scenes():
    first = sl.build_slide({**BUBBLE, "passes": [1, 1]}, (1920, 1080), FONTS, "x", 6, 6.4)
    rest = sl.build_slide({**BUBBLE, "passes": [2, 4]}, (1920, 1080), FONTS, "x", 6, 6.4)
    assert [first.states[-1].labels[i] for i in first.states[-1].order] == \
        [rest.states[0].labels[i] for i in rest.states[0].order]
    assert rest.states[-1].done == frozenset(range(5))


def test_cues_time_steps_to_the_narration():
    narration = "First look at the loop header. Much later in this sentence we finally reach the swap line."
    starts = sl.schedule([1, 1], [None, "the swap line"], narration, 10.0)
    words = sl.words_of(narration)
    expected = 10.0 * words.index("the", words.index("reach")) / len(words)
    assert starts[0] < 1.0
    assert abs(starts[1] - expected) < 0.3


def test_code_steps_highlight_and_underline():
    spec = {"kind": "code", "code": "a = 1\nb = 2\nc = a + b", "steps": [{"lines": [1]}, {"lines": "2-3", "note": "add"}]}
    slide = sl.build_slide(spec, (1920, 1080), FONTS, "one two three four five six", 6, 6.4)
    k, bar, dim, under, note = slide.state(100)
    assert (k, bar, note) == (1, (1.0, 3.0), "add") and under == 1.0
    assert slide.state(0)[0] == -1


@pytest.mark.parametrize("kind", ["code", "sort", "search", "array", "flow", "stack", "queue", "points", "title", "trick"])
@pytest.mark.parametrize("size", [(1920, 1080), (1080, 1920)])
def test_every_kind_draws_at_both_sizes(kind, size):
    spec = {
        "code": {"kind": "code", "code": "print('hi')"},
        "sort": BUBBLE,
        "search": {"kind": "search", "values": [1, 2, 3], "target": 3, "algorithm": "linear"},
        "array": {"kind": "array", "values": [3, 1], "steps": [{"op": "compare", "i": 0, "j": 1},
                                                              {"op": "swap", "i": 0, "j": 1},
                                                              {"op": "pointer", "label": "i", "i": 1},
                                                              {"op": "mark", "i": "all"}]},
        "flow": {"kind": "flow", "nodes": ["a", "b", "c", "d", "e", "f"]},
        "stack": {"kind": "stack", "ops": ["push 1", "push 2", "pop"]},
        "queue": {"kind": "queue", "ops": ["enqueue 1", "dequeue"]},
        "points": {"kind": "points", "title": "Why", "points": ["one", "two"]},
        "title": {"kind": "title", "text": "Hello"},
        "trick": {"kind": "trick", "number": 1, "title": "Command palette", "keys": ["Ctrl", "Shift", "P"],
                  "boxes": [{"text": "Opens every command", "cue": "words to"}, "No menus needed"]},
    }[kind]
    slide = sl.build_slide(dict(spec), size, FONTS, "some words to speak here", 4, 4.4)
    for t in (0, 1.0, 2.5, 99):
        frame = slide.frame(t)
        assert frame.size == size and frame.mode == "RGB"


# ---------------------------------------------------------------- in the pipeline


def test_the_code_brand_uses_slides_and_others_do_not(settings):
    assert load_brand(settings, "code-explainers").image.renderer == "slides"
    assert load_brand(settings, "storybook").image.renderer == "image"


def test_slides_never_call_the_image_model(settings, monkeypatch):
    project = make_project(settings, code_script())
    ctx = make_context(settings, project.id, log=quiet)
    assert all(images.card_key(ctx, s) is not None for s in ctx.script.scenes)

    def no_requests(*_a, **_kw):
        raise AssertionError("a slides video must not request an image")

    monkeypatch.setattr(images, "generate_image_logged", no_requests)
    from vidforge.pipeline import voice

    voice.run(make_context(settings, project.id, fake=True, log=quiet))
    images.run(make_context(settings, project.id, log=quiet))  # not fake: would hit the provider
    for scene in ctx.script.scenes:
        with Image.open(project.image(scene.index)) as img:
            assert img.size == (1920, 1080)


@requires_ffmpeg
def test_a_code_video_renders_end_to_end(settings):
    settings.encoder = "libx264"
    project = make_project(settings, code_script())
    log: list[str] = []
    run_to_end(settings, project.id, fake=True, log=log.append)
    assert any("sort slide" in line for line in log)
    final = project.dir / "final.mp4"
    info = ff.probe_media(settings.ffmpeg, final)
    assert info.width == 1920 and info.height == 1080 and info.fps == FPS
    for n in (1, 2, 3):
        assert (project.dir / "upload" / f"thumbnail_{n}.png").exists()
    # A second run redraws nothing.
    log.clear()
    run_to_end(settings, project.id, fake=True, log=log.append)
    assert any("0 animated" in line for line in log)


def test_a_still_code_card_shows_the_code_from_a_slide_spec():
    from vidforge.pipeline.slides import code_text

    assert code_text('{"kind": "code", "code": "x = 1"}') == "x = 1"
    assert code_text("x = 1") == "x = 1"


def test_a_code_walkthrough_continues_across_scenes(settings):
    from vidforge.pipeline import slides as slides_stage

    data = code_script()
    code = "int x = 5;\nint* p = &x;\n*p = 10;\nstd::cout << x;"
    for i, steps in ((0, [{"lines": [1]}, {"lines": [2]}]), (1, [{"lines": [3]}, {"lines": [4]}])):
        data["scenes"][i]["visual"] = "code"
        data["scenes"][i]["visual_source"] = json.dumps({"kind": "code", "title": "Pointers", "code": code, "steps": steps})
    data["scenes"][1]["visual_source"] = json.dumps({"kind": "code", "code": code, "steps": [{"lines": [3]}, {"lines": [4]}]})
    project = make_project(settings, data)
    ctx = make_context(settings, project.id, log=quiet)
    first, second = (slides_stage.spec_for(ctx, s) for s in ctx.script.scenes[:2])
    assert "_from" not in first
    assert second["_from"] == [2] and second["title"] == "Pointers"
    slide = slides_stage.build(ctx, ctx.script.scenes[1])
    assert slide.continues and slide.state(0)[1] == (1.0, 2.0)  # still on line 2 as it opens


# ---------------------------------------------------------------- tricks and backgrounds


@pytest.mark.parametrize("narration, title, keys, boxes", [
    ("First trick: use control shift p to open the command palette instantly.",
     "Trick 1", ["Ctrl", "Shift", "P"], ["Open the command palette instantly"]),
    ("Third trick: type multiple cursors with control alt and a click to edit several lines at once.",
     "Trick 3", ["Ctrl", "Alt", "Click"], ["Type multiple cursors", "Edit several lines at once"]),
    ("Sixth trick: column selection with control alt shift and mouse drag.",
     "Trick 6", ["Ctrl", "Alt", "Shift", "Mouse drag"], ["Column selection"]),
    ("Ninth trick: Zen mode with control k z removes all distractions.",
     "Trick 9", ["Ctrl", "K", "Z"], ["Zen mode", "Removes all distractions"]),
    ("Open the command palette and look around.", "", [], ["Open the command palette and look around"]),
])
def test_a_scene_without_a_slide_gets_one_from_its_narration(narration, title, keys, boxes):
    spec = sl.parse_spec("ai_image", None, None, "1. VS Code tricks", narration)
    assert (spec["kind"], spec["title"], spec["keys"]) == ("trick", title, keys)
    assert [b["text"] for b in spec["boxes"]] == boxes


def test_broken_slide_json_is_never_shown_as_code():
    spec = sl.parse_spec("code", '{"kind":"code","code":"a = 1', None, "t", "Next, a holds one.")
    assert spec["kind"] == "trick"
    assert sl.parse_spec("ai_image", None, None, "1. VS Code tricks")["text"] == "VS Code tricks"


def test_trick_boxes_appear_one_at_a_time():
    spec = {"kind": "trick", "title": "Zen mode", "keys": "Ctrl+K+Z",
            "boxes": [{"text": "Hides the panels", "cue": "hides the"}, {"text": "Esc twice to leave", "cue": "escape twice"}]}
    slide = sl.build_slide(spec, (1920, 1080), FONTS, "Press control k z and it hides the panels, then escape twice leaves.", 6, 6.4)
    assert slide.keys == ["Ctrl", "K", "Z"]
    assert slide.starts == sorted(slide.starts) and len(slide.starts) == 3
    assert slide.state(0)[0] == -1 and slide.state(99) == (2, 1.0)


def test_ten_videos_in_a_row_get_ten_backgrounds(settings):
    from vidforge.pipeline.slides import backdrop_for
    from vidforge.render.backdrops import BACKDROPS

    contexts = [make_context(settings, make_project(settings, code_script(), approved=False).id, log=quiet) for _ in range(10)]
    chosen = [backdrop_for(c) for c in contexts]
    assert len(BACKDROPS) == 10 and set(chosen) == set(BACKDROPS)
    assert [backdrop_for(c) for c in contexts] == chosen  # a video keeps its background


def test_only_the_colours_of_the_background_change():
    """Every colouring has its dots in the same places; between the dots there is nothing but the gradient."""
    from vidforge.render.backdrops import BACKDROPS, draw_backdrop

    for name in BACKDROPS:
        img = draw_backdrop((1920, 1080), name)
        assert max(max(c) for c in img.resize((96, 54)).getdata()) < 170  # dark enough for light text
        for y in (60, 540, 1020):
            row = [img.getpixel((x, y)) for x in range(1920)]
            assert max(abs(a - b) for p, q in zip(row, row[1:]) for a, b in zip(p, q)) <= 3, name
        r, g, b = img.getpixel((30, 1050))
        assert (r, g, b) != img.getpixel((60, 1050))  # a dot


def test_text_fades_in_from_the_real_background():
    """Halfway in, a point is lighter than the background behind it on every colouring, never a dark shape."""
    from vidforge.render.backdrops import BACKDROPS, draw_backdrop

    for name in BACKDROPS:
        slide = sl.build_slide({"kind": "points", "points": ["MMMMMMMMMMMM"]}, (960, 540), FONTS, "x", 4, 4.4, name)
        frame, plain = slide.paint((0, 0.4)).convert("L"), draw_backdrop((960, 540), name).convert("L")
        change = [a - b for a, b in zip(frame.getdata(), plain.getdata())]
        assert min(change) >= 0 and max(change) > 40, name
