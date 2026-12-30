"""Provider registry. Names here are the values used in config and brand profiles."""

from __future__ import annotations

from vidforge.config import Settings
from vidforge.providers.base import ImageProvider, TTSProvider

TTS_PROVIDERS = ("fake_tts", "kokoro_local")
IMAGE_PROVIDERS = (
    "fake_image", "pollinations_flux", "cloudflare_flux2_klein4b", "cloudflare_flux_schnell", "minimax_image01",
)
CLOUDFLARE_PROVIDERS = ("cloudflare_flux2_klein4b", "cloudflare_flux_schnell")

_tts_cache: dict[tuple, TTSProvider] = {}
_pollinations = None


def get_tts(name: str, settings: Settings) -> TTSProvider:
    if name == "fake_tts":
        from vidforge.providers.tts.fake import FakeTTS

        return FakeTTS()
    if name == "kokoro_local":
        from vidforge.providers.tts.kokoro_local import KokoroLocal

        # The model takes seconds to load, so keep one instance per model file.
        key = (name, str(settings.kokoro_model), str(settings.kokoro_voices))
        if key not in _tts_cache:
            _tts_cache[key] = KokoroLocal(settings.kokoro_model, settings.kokoro_voices)
        return _tts_cache[key]
    raise ValueError(f"Unknown TTS provider {name!r}. Known: {', '.join(TTS_PROVIDERS)}")


def missing_image_keys(name: str, settings: Settings) -> list[str]:
    """Names of the .env variables the provider still needs. Never returns values."""
    if name in CLOUDFLARE_PROVIDERS:
        return [
            key
            for key, value in (
                ("CLOUDFLARE_ACCOUNT_ID", settings.cloudflare_account_id),
                ("CLOUDFLARE_API_TOKEN", settings.cloudflare_api_token),
            )
            if not value
        ]
    if name == "minimax_image01":
        return [] if settings.minimax_api_key else ["MINIMAX_API_KEY"]
    return []


def get_image(name: str | None, settings: Settings) -> ImageProvider:
    """Build an image provider. `None` means the configured default."""
    name = name or settings.image_provider
    if name not in IMAGE_PROVIDERS:
        raise ValueError(f"Unknown image provider {name!r}. Known: {', '.join(IMAGE_PROVIDERS)}")
    missing = missing_image_keys(name, settings)
    if missing:
        raise ValueError(f"{name} needs {' and '.join(missing)} in .env")
    if name == "cloudflare_flux2_klein4b":
        from vidforge.providers.image.cloudflare_flux2_klein4b import CloudflareFlux2Klein4B

        return CloudflareFlux2Klein4B(settings.cloudflare_account_id, settings.cloudflare_api_token)
    if name == "cloudflare_flux_schnell":
        from vidforge.providers.image.cloudflare_flux_schnell import CloudflareFluxSchnell

        return CloudflareFluxSchnell(settings.cloudflare_account_id, settings.cloudflare_api_token)
    if name == "pollinations_flux":
        from vidforge.providers.image.pollinations import PollinationsFlux

        # One shared instance, so its request spacing holds across stages and regenerations.
        global _pollinations
        if _pollinations is None:
            _pollinations = PollinationsFlux(settings.pollinations_token)
        return _pollinations
    if name == "minimax_image01":
        from vidforge.providers.image.minimax_image01 import MiniMaxImage01

        return MiniMaxImage01(settings.minimax_api_key)
    from vidforge.providers.image.fake import FakeImage

    return FakeImage()
