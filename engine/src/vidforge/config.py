"""Settings come from three places, in rising priority:

1. Defaults in this file.
2. data/local_config.json — machine facts the tool detects itself (e.g. the working encoder).
3. Environment variables, including those loaded from .env.

Secrets are only ever read from the environment and never written to local_config.json.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from dotenv import load_dotenv
from pydantic import BaseModel, Field, SecretStr

ENCODER_CANDIDATES = ("h264_qsv", "h264_amf", "libx264")
DEFAULT_IMAGE_PROVIDER = "cloudflare_flux2_klein4b"
# Used when no provider is forced and no Cloudflare key is set: free, no account needed.
KEYLESS_IMAGE_PROVIDER = "pollinations_flux"
REPO_ROOT = Path(__file__).resolve().parents[2]

FPS = 30
VIDEO_SIZE = (1920, 1080)
SCENE_PAUSE_S = 0.35


class Settings(BaseModel):
    home: Path
    ffmpeg: str = "ffmpeg"
    ffprobe: str = "ffprobe"
    encoder: str | None = None
    kokoro_model: Path
    kokoro_voices: Path
    upscaler_path: Path
    # Pocket TTS, which reads in a copy of the user's own voice (vidforge.voice_clone).
    clone_model_dir: Path = Path("models/pocket-tts")
    # Real-ESRGAN as an ONNX model, run on the CPU through onnxruntime (shipped with kokoro-onnx):
    # works inside Docker and on PCs without a usable graphics driver. Preferred when present.
    upscaler_onnx: Path = Path("models/realesr-animevideov3-x4.onnx")
    # None means "not forced": the brand profile's provider, then the default, is used.
    image_provider_override: str | None = None
    cloudflare_account_id: str | None = None
    cloudflare_api_token: SecretStr | None = None
    cloudflare_free_neurons_per_day: float = 10_000
    minimax_api_key: SecretStr | None = None
    pollinations_token: SecretStr | None = None
    # Local automation API (`vf serve`). The token is required for every call but /health.
    api_token: SecretStr | None = None
    api_host: str = "127.0.0.1"
    api_port: int = 8765
    # Six, because the free image service answers "busy, retry after 10s" in waves.
    image_retries: int = 6
    # A busy or rate-limited image service is waited out for this long per picture.
    image_patience_s: float = 480.0
    image_concurrency: int = 4
    clip_concurrency: int = 3
    # Lint fails scripts shorter than this, at the voice's measured rate.
    min_script_minutes: float = 8.0
    budget_per_video_usd: float = 1.00
    budget_per_month_usd: float = 25.00
    min_free_disk_gb: float = 5.0
    owner_id: str = "local"

    @property
    def image_provider(self) -> str:
        if self.image_provider_override:
            return self.image_provider_override
        has_cloudflare = bool(self.cloudflare_account_id and self.cloudflare_api_token)
        return DEFAULT_IMAGE_PROVIDER if has_cloudflare else KEYLESS_IMAGE_PROVIDER

    # Paths derived from home
    @property
    def onnx_upscaler_path(self) -> Path:
        return self.upscaler_onnx if self.upscaler_onnx.is_absolute() else self.home / self.upscaler_onnx

    @property
    def data_dir(self) -> Path:
        return self.home / "data"

    @property
    def projects_dir(self) -> Path:
        return self.data_dir / "projects"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "vidforge.db"

    @property
    def local_config_path(self) -> Path:
        return self.data_dir / "local_config.json"

    def resource_dir(self, name: str) -> Path:
        """brands/, fonts/ or music/: the copy under home wins, else the one shipped in the repo."""
        local = self.home / name
        return local if local.is_dir() else REPO_ROOT / name


class LocalConfig(BaseModel):
    """Machine-specific facts detected by `vf doctor`."""

    encoder: str | None = None
    ffmpeg: str | None = None  # full paths found by `vf doctor`
    ffprobe: str | None = None
    extra: dict[str, str] = Field(default_factory=dict)


def _home() -> Path:
    return Path(os.environ.get("VF_HOME") or Path.cwd()).resolve()


def read_local_config(path: Path) -> LocalConfig:
    if not path.exists():
        return LocalConfig()
    return LocalConfig.model_validate_json(path.read_text(encoding="utf-8"))


def write_local_config(path: Path, cfg: LocalConfig) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cfg.model_dump(), indent=2), encoding="utf-8")


def load_settings(home: Path | None = None) -> Settings:
    home = (home or _home()).resolve()
    load_dotenv(home / ".env", override=False)
    env = os.environ

    local = read_local_config(home / "data" / "local_config.json")

    def path_env(key: str, default: str) -> Path:
        p = Path(env.get(key) or default)
        return p if p.is_absolute() else home / p

    key = env.get("MINIMAX_API_KEY") or None
    poll = env.get("POLLINATIONS_TOKEN") or env.get("POLLINATIONS_API_KEY") or None
    api_token = env.get("VF_API_TOKEN") or None
    cf_token = env.get("CLOUDFLARE_API_TOKEN") or None
    return Settings(
        home=home,
        ffmpeg=env.get("VF_FFMPEG") or local.ffmpeg or "ffmpeg",
        ffprobe=env.get("VF_FFPROBE") or local.ffprobe or "ffprobe",
        encoder=env.get("VF_ENCODER") or local.encoder,
        kokoro_model=path_env("VF_KOKORO_MODEL", "models/kokoro/kokoro-v1.0.onnx"),
        kokoro_voices=path_env("VF_KOKORO_VOICES", "models/kokoro/voices-v1.0.bin"),
        clone_model_dir=path_env("VF_CLONE_MODEL", "models/pocket-tts"),
        upscaler_path=path_env("VF_REALESRGAN", "data/tools/realesrgan/realesrgan-ncnn-vulkan.exe"),
        upscaler_onnx=path_env("VF_UPSCALER_ONNX", "models/realesr-animevideov3-x4.onnx"),
        image_provider_override=env.get("VF_IMAGE_PROVIDER") or None,
        cloudflare_account_id=env.get("CLOUDFLARE_ACCOUNT_ID") or None,
        cloudflare_api_token=SecretStr(cf_token) if cf_token else None,
        cloudflare_free_neurons_per_day=float(env.get("VF_CLOUDFLARE_FREE_NEURONS_PER_DAY") or 10_000),
        minimax_api_key=SecretStr(key) if key else None,
        pollinations_token=SecretStr(poll) if poll else None,
        api_token=SecretStr(api_token) if api_token else None,
        api_host=env.get("VF_API_HOST") or "127.0.0.1",
        api_port=int(env.get("VF_API_PORT") or 8765),
        min_script_minutes=float(env.get("VF_MIN_SCRIPT_MINUTES") or 8.0),
        budget_per_video_usd=float(env.get("VF_BUDGET_PER_VIDEO_USD") or 1.00),
        budget_per_month_usd=float(env.get("VF_BUDGET_PER_MONTH_USD") or 25.00),
    )
