import pytest

from vidforge.brands import CaptionProfile
from vidforge.render.captions import build_cues, font_family, render_ass, scene_cues, split_phrases
from vidforge.render.ffmpeg import zoompan_filter
from vidforge.timeline import SceneTiming, build_timeline


def test_timeline_carries_rounding_error_forward():
    # 1.01s + 0.35s pause = 40.8 frames each: naive rounding would drift by 0.2 frames per scene.
    audio = [1.01] * 50
    timings = build_timeline(audio)
    total_frames = sum(t.frames for t in timings)
    narration = sum(a + 0.35 for a in audio)
    assert abs(total_frames / 30 - narration) <= 1 / 30
    assert {t.frames for t in timings} == {40, 41}
    assert timings[0].start_frame == 0
    assert all(b.start_frame == a.start_frame + a.frames for a, b in zip(timings, timings[1:]))


def test_timeline_never_gives_a_scene_zero_frames():
    assert all(t.frames >= 1 for t in build_timeline([0.0, 0.0, 0.0], pause_s=0.0))


def test_split_phrases_respects_limits():
    text = (
        "Two friends start saving on the same day. One of them ends up with far more, "
        "and the reason is not luck."
    )
    phrases = split_phrases(text)
    assert " ".join(phrases) == text
    assert all(len(p.split()) <= 7 and len(p) <= 42 for p in phrases)
    assert any(p.endswith("day.") for p in phrases)  # breaks at the sentence end


def test_one_long_word_is_kept_whole():
    assert split_phrases("a " + "x" * 60 + " b") == ["a", "x" * 60, "b"]


def test_cues_share_time_by_characters_and_stay_inside_the_scene():
    timing = SceneTiming(index=2, audio_s=6.0, start_frame=300, frames=191)  # starts at 10.0s
    cues = scene_cues("Both put away the same small amount every month. Neither earns much.", timing)
    assert cues[0].start_s == 10.0
    assert cues[-1].end_s == pytest.approx(16.0)  # ends with the speech, before the pause
    assert all(a.end_s == pytest.approx(b.start_s) for a, b in zip(cues, cues[1:]))
    assert all(c.end_s <= timing.start_s + timing.duration_s for c in cues)
    longest = max(cues, key=lambda c: len(c.text))
    assert (longest.end_s - longest.start_s) == max(c.end_s - c.start_s for c in cues)


def test_ass_file_uses_brand_style():
    timings = build_timeline([1.65, 2.0])
    cues = build_cues(["Hello there {friend}.", "Second scene."], timings)
    ass = render_ass(cues, CaptionProfile(font="Montserrat-Bold", size=64, colour="#FFF4D6", outline=4, margin_bottom=120))
    assert "PlayResX: 1920" in ass and "PlayResY: 1080" in ass
    assert "Style: Caption,Montserrat,64,&H00D6F4FF," in ass  # colour is stored blue-green-red
    assert ",-1,0,0,0,100,100,0,0,1,4,1,2,120,120,120,1" in ass  # bold, outline 4, bottom margin 120
    assert "Dialogue: 0,0:00:00.00,0:00:01.65,Caption,,0,0,0,,Hello there (friend)." in ass
    assert "Dialogue: 0,0:00:02.00," in ass  # scene 2 starts after 1.65s + 0.35s pause
    assert font_family("Montserrat-Bold") == ("Montserrat", True)
    assert font_family("Inter") == ("Inter", False)


@pytest.mark.parametrize("motion", ["zoom_in", "zoom_out", "pan_left", "pan_right"])
def test_zoompan_filter(motion):
    f = zoompan_filter(motion, 150)
    assert f.startswith("scale=7680:4320:flags=lanczos,zoompan=")
    assert ":d=150:s=1920x1080:fps=30" in f
    assert "/149" in f


def test_zoompan_rejects_unknown_motion():
    with pytest.raises(ValueError):
        zoompan_filter("spin", 10)
