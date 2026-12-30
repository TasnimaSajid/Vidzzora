"""Brand profiles: one YAML file per channel that fixes its look, voice and writing rules."""

from __future__ import annotations

import re

from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field

from vidforge.config import Settings
from vidforge.render.stickman import split_prompt


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VoiceProfile(_Strict):
    provider: str = "kokoro_local"
    voice_id: str
    speed: float = 1.0
    # Words a minute of speech, keyed by speed ("1.00"), written by `vf measure-voice`.
    measured_wpm: dict[str, float] = Field(default_factory=dict)


class UpscaleProfile(_Strict):
    """Optional Real-ESRGAN pass between images and clips. Sharpens edges; flattens grain."""

    enabled: bool = False
    model: str = "realesr-animevideov3"
    scale: int = Field(default=2, ge=2, le=4)


# Camera and lighting direction added to every scene prompt, so the image model gets a
# shot description instead of a bare subject. Brands with a flat look (stickman) override it.
CINEMATIC_DIRECTION = (
    "cinematic film still, wide 16:9 frame, rule-of-thirds composition, dramatic volumetric "
    "lighting, soft depth of field, bright vivid colours, crisp clean details, sharp focus"
)


# Shot types that put a person far from the camera. The free image models draw a face that
# small as a smear, so a brand with `framing: faces-large` swaps them for a medium shot.
# Camera angles ("low angle shot", "high angle shot") are not distances and stay as written.
FAR_SHOTS = (
    "extreme wide establishing shot", "wide establishing shot", "establishing wide shot",
    "extreme wide shot", "wide angle shot", "wide shot", "establishing shot",
    "extreme long shot", "long shot", "aerial shot", "aerial view", "drone shot",
    "bird's-eye view", "bird's eye view", "birds-eye view",
)
# One person the picture is about. Pronouns alone do not count ("their windmills" is a place).
PERSON_WORDS = frozenset(
    "girl boy man woman child kid baby toddler person grandmother grandfather grandma grandpa "
    "mother father mom dad king queen prince princess shepherd farmer soldier merchant traveller "
    "traveler hero heroine friend brother sister son daughter wife husband teacher student nurse "
    "doctor knight wizard witch giant hunter fisherman sailor".split()
)
# A group of people: a medium shot would crop the group, so the wide shot stays.
GROUP_WORDS = frozenset(
    "people villagers crowd children kids family friends parents soldiers neighbours neighbors "
    "townsfolk crowds".split()
)
# Asked for on purpose: a full-figure action shot keeps its framing (a running child with the
# whole village behind still reads when the child is the main subject).
FULL_FIGURE = re.compile(r"\bfull[- ](?:body|figure|length)\b", re.IGNORECASE)


def frame_for_faces(image_prompt: str) -> str:
    """A far shot of one person becomes a medium shot, so the face is big enough to draw.
    Places, groups and prompts that ask for a full-body figure keep their framing."""
    lowered = image_prompt.lower()
    words = set(re.findall(r"[a-z]+", lowered))
    if not words & PERSON_WORDS or words & GROUP_WORDS or FULL_FIGURE.search(image_prompt):
        return image_prompt
    for shot in FAR_SHOTS:
        at = lowered.find(shot)
        if at != -1 and at < 40:  # the shot type opens the prompt, as the script brief asks
            medium = "Medium shot" if image_prompt[at].isupper() else "medium shot"
            return f"{image_prompt[:at]}{medium}{image_prompt[at + len(shot):]}"
    return image_prompt


# Text-encoder budget. Pollinations' free endpoint runs a Stable Diffusion 1.5 model whose CLIP
# text encoder reads 75 tokens and ignores the rest (tested December 2026: a prompt cut at token
# 75 returned the identical picture). The estimate counts words and punctuation the way CLIP's
# tokenizer splits them, a long word as two; on 70 real prompts it was within 6 of the true count.
_TOKEN_PIECES = re.compile(r"[A-Za-z]+|\d|[^\sA-Za-z\d]")


def estimate_tokens(text: str) -> int:
    """Rough CLIP token count of a prompt. No tokenizer needed."""
    return sum(1 + (p.isalpha() and len(p) >= 10) for p in _TOKEN_PIECES.findall(text))


class ImageProfile(_Strict):
    # None means "use the configured default provider".
    provider: str | None = None
    style_prefix: str
    # Shot direction appended to ai_image scenes (not diagrams or code slides).
    direction: str = CINEMATIC_DIRECTION
    # Pass applied to every picture the model returns: "none" or "storybook" (daylight
    # brightness and richer colour; see render/finish.py).
    finish: Literal["none", "storybook"] = "none"
    # "faces-large": far shots of people become medium shots (see frame_for_faces).
    framing: Literal["free", "faces-large"] = "free"
    # "stickman": the model paints only the place and the engine draws the stick figures on
    # top (render/stickman.py), because the free model cannot draw a stick figure.
    characters: Literal["model", "stickman"] = "model"
    # "slides": no image model at all. Every scene is an animated slide drawn by the engine
    # from the scene's visual_source (code with moving highlights, sorting boxes, flows...);
    # see render/slides.py. Used by the code explainers.
    renderer: Literal["image", "slides"] = "image"
    style_suffix: str = "no text, no letters, no logos, no watermarks"
    seed: int | None = None  # ignored by providers without seed support
    upscale: UpscaleProfile = Field(default_factory=UpscaleProfile)


class CaptionProfile(_Strict):
    font: str = "Montserrat-Bold"
    size: int = 64
    colour: str = "#FFFFFF"
    outline: int = 4
    margin_bottom: int = 120
    # How a scene's big title comes on: "pop" settles in the middle of the frame; "bounce"
    # drops the words in one by one near the top, the last word in yellow (render/captions.py).
    title_style: Literal["pop", "bounce"] = "pop"


# Shipped in engine/music/ with a licence note beside each track (CC BY 4.0, Tanner Helland).
DEFAULT_MUSIC = "music/hidden-tears.mp3"


class MusicProfile(_Strict):
    # Path under the engine folder (or VF_HOME). An empty string renders without music.
    track: str | None = DEFAULT_MUSIC
    # Level of the music bed under the voice, after the bed is normalised to -18 LUFS.
    # -20 keeps it well under the narration: present in the pauses, never in the way.
    volume_db: float = -20


class WritingProfile(_Strict):
    tone: str = ""
    structures: list[str] = Field(default_factory=list)
    banned_phrases: list[str] = Field(default_factory=list)
    # Lint flags narration that tells viewers what to do with their money.
    flag_advice: bool = False
    extra_rules: list[str] = Field(default_factory=list)


class Brand(_Strict):
    id: str
    niche: str
    language: str = "en"
    voice: VoiceProfile
    image: ImageProfile
    captions: CaptionProfile = Field(default_factory=CaptionProfile)
    music: MusicProfile = Field(default_factory=MusicProfile)
    writing: WritingProfile = Field(default_factory=WritingProfile)


def list_brands(settings: Settings) -> list[str]:
    return sorted(p.stem for p in settings.resource_dir("brands").glob("*.yaml"))


def brand_file(settings: Settings, brand_id: str):
    return settings.resource_dir("brands") / f"{brand_id}.yaml"


def load_brand(settings: Settings, brand_id: str) -> Brand:
    path = brand_file(settings, brand_id)
    if not path.exists():
        known = ", ".join(list_brands(settings)) or "none"
        raise FileNotFoundError(f"No brand profile {brand_id!r}. Known brands: {known}")
    brand = Brand.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
    if brand.id != brand_id:
        raise ValueError(f"{path.name} declares id {brand.id!r}; it must match the file name")
    return brand


def compose_image_prompt(brand: Brand, image_prompt: str, hint: str = "", token_budget: int | None = None) -> str:
    """style_prefix + scene prompt (+ the direction hint) + style_suffix.

    With a `token_budget` (a model that reads only so many tokens) the style lead and the scene
    come first and always go in; the hint and the suffix are added only while the estimate
    stays within the budget, because words past it are never read and only push the scene out.
    """
    if brand.image.framing == "faces-large":
        image_prompt = frame_for_faces(image_prompt)
    if brand.image.characters == "stickman":
        image_prompt = split_prompt(image_prompt)[0]  # the stickmen are drawn later, not asked for
    clean = lambda p: " ".join(p.split()).strip(" ,.") if p else ""  # noqa: E731
    parts = [clean(brand.image.style_prefix), clean(image_prompt)]
    for extra in (hint, brand.image.style_suffix):
        extra = clean(extra)
        if not extra:
            continue
        if token_budget is not None and estimate_tokens(", ".join(p for p in parts + [extra] if p)) > token_budget:
            continue
        parts.append(extra)
    return ", ".join(p for p in parts if p)
