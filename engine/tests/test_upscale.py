import json
from pathlib import Path

import pytest
from PIL import Image

from vidforge import doctor
from vidforge.approval import approve
from vidforge.brands import load_brand
from vidforge.config import REPO_ROOT
from vidforge.pipeline import PipelineError, upscale
from vidforge.pipeline.runner import make_context
from vidforge.project import new_project
from vidforge.render import ffmpeg as ff
from vidforge.render import upscale as up

FIXTURE = Path(__file__).parent / "fixtures" / "sample_8_scenes" / "script.json"
REAL_EXE = REPO_ROOT / "data" / "tools" / "realesrgan" / "realesrgan-ncnn-vulkan.exe"


def quiet(_msg):
    pass


def project_with_images(settings, brand="money-stories"):
    project = new_project(settings, brand, "Upscale test")
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["brand"] = brand
    if brand == "ancient-history":
        data["structure"] = "how-it-was-built"
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    approve(settings, project)
    for i in range(1, 9):
        image = project.image(i)
        image.parent.mkdir(exist_ok=True)
        Image.new("RGB", (1920, 1080), (i * 20, 90, 120)).save(image)
        # What the provider returned, before it was resized to 1080p.
        Image.new("RGB", (1024, 576), (i * 20, 90, 120)).save(image.with_name(f"{image.stem}_original.jpg"))
    return project


@pytest.fixture
def fake_upscaler(monkeypatch, settings):
    """A stand-in for the CPU sharpener: the stage picks the ONNX model when its file exists."""
    calls = []
    model = settings.onnx_upscaler_path
    model.parent.mkdir(parents=True, exist_ok=True)
    model.write_bytes(b"")

    def fake(model, source, out_path, *, width, height, **kw):
        calls.append((source.name, "realesr-animevideov3", 2))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (width, height), (1, 2, 3)).save(out_path)

    monkeypatch.setattr(up, "upscale_onnx", fake)
    return calls


def test_brand_switches(settings):
    money = load_brand(settings, "money-stories").image.upscale
    assert (money.enabled, money.model, money.scale) == (True, "realesr-animevideov3", 2)
    assert load_brand(settings, "ancient-history").image.upscale.enabled is False


def test_stage_upscales_the_provider_original_and_caches_by_image_hash(settings, fake_upscaler):
    project = project_with_images(settings)
    ctx = make_context(settings, project.id, log=quiet)
    upscale.run(ctx)
    assert len(fake_upscaler) == 8
    assert fake_upscaler[0] == ("scene_001_original.jpg", "realesr-animevideov3", 2)
    assert Image.open(project.upscaled(1)).size == (1920, 1080)
    assert upscale.frame_image(ctx, 3) == project.upscaled(3)  # clips animate the upscaled still

    upscale.run(make_context(settings, project.id, log=quiet))
    assert len(fake_upscaler) == 8  # second run: all cached

    # A regenerated image changes its hash, so only that scene is upscaled again.
    Image.new("RGB", (1024, 576), (250, 250, 0)).save(project.dir / "images" / "scene_005_original.jpg")
    upscale.run(make_context(settings, project.id, log=quiet))
    assert [c[0] for c in fake_upscaler[8:]] == ["scene_005_original.jpg"]


def test_stage_is_off_for_ancient_history(settings, fake_upscaler):
    project = project_with_images(settings, brand="ancient-history")
    ctx = make_context(settings, project.id, log=quiet)
    upscale.run(ctx)
    assert fake_upscaler == []
    assert not (project.dir / "upscaled").exists()
    assert upscale.frame_image(ctx, 3) == project.image(3)


def test_dry_runs_skip_the_upscaler(settings, fake_upscaler):
    project = project_with_images(settings)
    ctx = make_context(settings, project.id, fake=True, log=quiet)
    upscale.run(ctx)
    assert fake_upscaler == []
    assert upscale.frame_image(ctx, 1) == project.image(1)


def test_enabled_brand_skips_with_a_clear_note_when_the_tool_is_missing(settings):
    project = project_with_images(settings)
    notes = []
    ctx = make_context(settings, project.id, log=notes.append)
    upscale.run(ctx)  # no error: a missing sharpener must never stop a run
    assert any("not found" in n and "vf doctor" in n for n in notes)
    assert upscale.frame_image(ctx, 1) == project.image(1)


def test_a_failing_tool_leaves_the_plain_pictures_in_place(settings, monkeypatch):
    project = project_with_images(settings)
    model = settings.onnx_upscaler_path
    model.parent.mkdir(parents=True, exist_ok=True)
    model.write_bytes(b"")

    def broken(model, source, out_path, **kw):
        raise up.UpscaleError("the sharpener model could not be loaded: bad file")

    monkeypatch.setattr(up, "upscale_onnx", broken)
    notes = []
    ctx = make_context(settings, project.id, log=notes.append)
    upscale.run(ctx)
    assert any("not sharpened" in n for n in notes) and any("not working on this machine" in n for n in notes)
    assert upscale.frame_image(ctx, 1) == project.image(1)


def test_a_stale_sharpened_picture_is_not_used(settings, fake_upscaler):
    project = project_with_images(settings)
    ctx = make_context(settings, project.id, log=quiet)
    upscale.run(ctx)
    assert upscale.frame_image(ctx, 2) == project.upscaled(2)
    # The picture changes (regenerated) but the sharpening has not run yet: use the new plain picture.
    Image.new("RGB", (1024, 576), (0, 250, 250)).save(project.dir / "images" / "scene_002_original.jpg")
    assert upscale.frame_image(ctx, 2) == project.image(2)


def test_amd_layer_workaround_is_applied_inside_the_tool(settings, tmp_path, monkeypatch):
    seen = {}

    def fake_run(cmd, **kw):
        seen.update(cmd=cmd, env=kw["env"], cwd=kw["cwd"])
        Image.new("RGB", (2048, 1152), (9, 9, 9)).save(cmd[cmd.index("-o") + 1])

        class Proc:
            returncode = 0
            stderr = ""

        return Proc()

    exe = tmp_path / "tool" / "realesrgan-ncnn-vulkan.exe"
    (exe.parent / "models").mkdir(parents=True)
    exe.write_bytes(b"")
    (exe.parent / "models" / "realesr-animevideov3-x2.param").write_text("")
    monkeypatch.setattr(up.subprocess, "run", fake_run)
    monkeypatch.delenv("DISABLE_LAYER_AMD_SWITCHABLE_GRAPHICS_1", raising=False)

    source = tmp_path / "in.jpg"
    Image.new("RGB", (1024, 576)).save(source)
    up.upscale(exe, source, tmp_path / "out" / "a.png", width=1920, height=1080)

    assert seen["env"]["DISABLE_LAYER_AMD_SWITCHABLE_GRAPHICS_1"] == "1"
    assert seen["cwd"] == exe.parent
    assert seen["cmd"][seen["cmd"].index("-n") + 1] == "realesr-animevideov3"
    assert seen["cmd"][seen["cmd"].index("-s") + 1] == "2"
    assert Image.open(tmp_path / "out" / "a.png").size == (1920, 1080)  # 2048x1152 fitted down
    assert not (tmp_path / "out" / "a_raw.png").exists()


def test_upscale_errors_are_reported(tmp_path, monkeypatch):
    exe = tmp_path / "realesrgan-ncnn-vulkan.exe"
    with pytest.raises(up.UpscaleError, match="not found"):
        up.upscale(exe, tmp_path / "in.jpg", tmp_path / "out.png", width=1920, height=1080)
    exe.write_bytes(b"")
    with pytest.raises(up.UpscaleError, match="model"):
        up.upscale(exe, tmp_path / "in.jpg", tmp_path / "out.png", width=1920, height=1080)


def test_doctor_warns_when_a_brand_wants_a_missing_upscaler(settings):
    c = doctor.check_upscaler(settings)
    assert c.status is doctor.Status.WARN  # runs go on with plain pictures, so not a failure
    assert "not found" in c.detail and "money-stories" in c.detail and "runs go on" in c.detail


def test_doctor_skips_when_no_brand_uses_it(settings, home):
    for brand in ("money-stories", "storybook"):  # leave only brands without upscaling
        (home / "brands" / f"{brand}.yaml").unlink(missing_ok=True)
    c = doctor.check_upscaler(settings)
    assert c.status is doctor.Status.SKIP and "no brand uses it" in c.detail


def test_encode_quality_settings():
    assert ff.video_encode_args("h264_qsv", "clip")[2:6] == ["-preset", "medium", "-global_quality", "14"]
    assert ff.video_encode_args("h264_qsv", "final")[2:6] == ["-preset", "medium", "-global_quality", "16"]
    assert "-crf" in ff.video_encode_args("libx264", "clip")
    assert ff.video_encode_args("mystery")[:2] == ["-c:v", "mystery"]


@pytest.mark.live
def test_real_upscaler_runs(settings, tmp_path):
    if not REAL_EXE.exists():
        pytest.skip("realesrgan-ncnn-vulkan not installed")
    source = tmp_path / "in.png"
    Image.new("RGB", (256, 144), (40, 140, 130)).save(source)
    up.upscale(REAL_EXE, source, tmp_path / "out.png", width=512, height=288)
    assert Image.open(tmp_path / "out.png").size == (512, 288)


def test_the_cpu_model_is_preferred_and_a_windows_build_is_not_run_elsewhere(settings, monkeypatch):
    project = project_with_images(settings)
    ctx = make_context(settings, project.id, log=quiet)
    assert upscale.tool(ctx) is None
    exe = settings.upscaler_path
    exe.parent.mkdir(parents=True, exist_ok=True)
    exe.write_bytes(b"")
    monkeypatch.setattr(upscale.os, "name", "posix")
    assert upscale.tool(ctx) is None  # a .exe cannot run inside the Linux engine container
    monkeypatch.setattr(upscale.os, "name", "nt")
    assert upscale.tool(ctx) == ("vulkan", exe)
    model = settings.onnx_upscaler_path
    model.parent.mkdir(parents=True, exist_ok=True)
    model.write_bytes(b"")
    assert upscale.tool(ctx) == ("onnx", model)  # the CPU model wins when both are there


ONNX_MODEL = REPO_ROOT / "models" / "realesr-animevideov3-x4.onnx"


def test_cpu_sharpener_runs_on_a_small_picture(tmp_path):
    if not ONNX_MODEL.exists():
        pytest.skip("models/realesr-animevideov3-x4.onnx not present")
    source = tmp_path / "in.png"
    img = Image.new("RGB", (96, 54), (40, 140, 130))
    from PIL import ImageDraw

    ImageDraw.Draw(img).rectangle((30, 15, 66, 40), fill=(230, 200, 90))
    img.save(source)
    up.upscale_onnx(ONNX_MODEL, source, tmp_path / "out.png", width=192, height=108)
    with Image.open(tmp_path / "out.png") as out:
        assert out.size == (192, 108)
        # The yellow box is still a yellow box: sharpening does not scramble the picture.
        assert out.getpixel((96, 54))[0] > 180 and out.getpixel((10, 10))[2] > 100
