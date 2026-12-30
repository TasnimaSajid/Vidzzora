"""Stick figures drawn by the engine on top of the model's cartoon background.

The free image model (Stable Diffusion 1.5 behind Pollinations' keyless endpoint) does not know
what a stick figure is: fourteen test pictures with seven wordings gave ordinary people or empty
rooms (December 2026). So for a stickman brand the model paints only the place, and this module
draws the stickmen: black lines, a white round head with a simple face, posed from the words of
the scene ("a black stickman sitting on a bench, feeding pigeons" -> one sitting stickman).

Pure Pillow. The figure is drawn at twice the size and scaled down, so the lines are smooth.
"""

from __future__ import annotations

import math
import re

from PIL import Image, ImageDraw

STICKMAN_RECIPE = 1  # bump when the drawing changes, so cached pictures are made again

# Phrases of an image prompt that are about the stick figures, not the place.
STICK_WORDS = re.compile(r"\bstick[- ]?(?:man|men|figures?|people|person)\b", re.IGNORECASE)

# Pose words, checked in this order; the first that matches wins. "stand" is the default.
POSES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("lie", re.compile(r"\b(lying|lies|lie|sleep\w*|asleep|napping|resting on (?:the|a) (?:bed|floor|grass|ground))\b", re.I)),
    ("float", re.compile(r"\b(float\w*|fly\w*|flies|hover\w*|levitat\w*|upside[- ]down|in mid-?air|swim\w*)\b", re.I)),
    ("fall", re.compile(r"\b(fall\w*|fell|trip\w*|slip\w*|tumbl\w*)\b", re.I)),
    ("sit", re.compile(r"\b(sit\w*|sat|seated|kneel\w*|crouch\w*|squat\w*)\b", re.I)),
    ("jump", re.compile(r"\b(jump\w*|leap\w*|hop\w*|bounc\w*)\b", re.I)),
    ("run", re.compile(r"\b(run\w*|ran|sprint\w*|rush\w*|chas\w*|flee\w*|escap\w*|dash\w*)\b", re.I)),
    ("cheer", re.compile(r"\b(cheer\w*|celebrat\w*|danc\w*|arms? (?:up|raised)|triumph\w*|excited)\b", re.I)),
    ("wave", re.compile(r"\b(wav\w*|greet\w*|hello|feed\w*|throw\w*|toss\w*|reach\w*)\b", re.I)),
    ("point", re.compile(r"\b(point\w*|show\w*|present\w*|explain\w*|teach\w*)\b", re.I)),
    ("hold", re.compile(r"\b(hold\w*|carry\w*|lift\w*|push\w*|pull\w*|hug\w*|grab\w*|read\w*|look\w* at)\b", re.I)),
    ("think", re.compile(r"\b(think\w*|wonder\w*|puzzl\w*|confus\w*|scratch\w*|ponder\w*)\b", re.I)),
    ("walk", re.compile(r"\b(walk\w*|stroll\w*|wander\w*|step\w*|march\w*|climb\w*|hik\w*)\b", re.I)),
)
SAD = re.compile(r"\b(sad|cry\w*|tear\w*|upset|worried|scared|afraid|frighten\w*|shock\w*|angry|tired|lonely)\b", re.I)
COUNTS = {"two": 2, "pair": 2, "both": 2, "three": 3, "several": 3, "group": 3, "crowd": 3, "friends": 2}

# Joint positions for each pose, in figure units: x to the right, y down, the feet line at
# y = 0 and the top of the head at y = -1. Keys: neck, hip, two elbows, two hands, two knees,
# two feet. The head sits above the neck.
HEAD_R = 0.12
_STAND = {"neck": (0, -0.74), "hip": (0, -0.40), "el1": (-0.12, -0.58), "ha1": (-0.17, -0.42),
          "el2": (0.12, -0.58), "ha2": (0.17, -0.42), "kn1": (-0.07, -0.20), "ft1": (-0.11, 0),
          "kn2": (0.07, -0.20), "ft2": (0.11, 0)}
POSE_JOINTS: dict[str, dict[str, tuple[float, float]]] = {
    "stand": _STAND,
    "walk": {**_STAND, "el1": (-0.10, -0.58), "ha1": (-0.18, -0.46), "el2": (0.10, -0.58), "ha2": (0.20, -0.50),
             "kn1": (-0.10, -0.21), "ft1": (-0.20, 0), "kn2": (0.10, -0.19), "ft2": (0.15, 0)},
    "run": {"neck": (0.06, -0.72), "hip": (0, -0.40), "el1": (-0.10, -0.62), "ha1": (-0.20, -0.52),
            "el2": (0.18, -0.58), "ha2": (0.22, -0.70), "kn1": (0.16, -0.26), "ft1": (0.10, -0.06),
            "kn2": (-0.08, -0.18), "ft2": (-0.24, -0.04)},
    "sit": {"neck": (0, -0.62), "hip": (0, -0.28), "el1": (-0.10, -0.46), "ha1": (0.04, -0.34),
            "el2": (0.12, -0.46), "ha2": (0.20, -0.36), "kn1": (0.24, -0.29), "ft1": (0.22, 0),
            "kn2": (0.27, -0.28), "ft2": (0.27, 0)},
    "jump": {"neck": (0, -0.80), "hip": (0, -0.46), "el1": (-0.16, -0.88), "ha1": (-0.24, -1.00),
             "el2": (0.16, -0.88), "ha2": (0.24, -1.00), "kn1": (-0.14, -0.30), "ft1": (-0.08, -0.12),
             "kn2": (0.14, -0.30), "ft2": (0.08, -0.12)},
    "cheer": {**_STAND, "el1": (-0.16, -0.84), "ha1": (-0.22, -0.98), "el2": (0.16, -0.84), "ha2": (0.22, -0.98)},
    "wave": {**_STAND, "el2": (0.20, -0.70), "ha2": (0.24, -0.90)},
    "point": {**_STAND, "el2": (0.18, -0.66), "ha2": (0.34, -0.68)},
    "hold": {**_STAND, "el1": (-0.10, -0.56), "ha1": (0.06, -0.52), "el2": (0.14, -0.58), "ha2": (0.16, -0.52)},
    "think": {**_STAND, "el2": (0.14, -0.66), "ha2": (0.06, -0.84)},
    # Falling is a figure with its arms flung up, tipped over (see _turn).
    "fall": {**_STAND, "el1": (-0.18, -0.80), "ha1": (-0.30, -0.90), "el2": (0.18, -0.80), "ha2": (0.30, -0.90),
             "kn1": (-0.12, -0.22), "ft1": (-0.06, -0.02), "kn2": (0.10, -0.18), "ft2": (0.22, -0.04)},
    # Lying and floating are a standing figure turned on its side (see _turn).
    "lie": _STAND,
    "float": {**_STAND, "el1": (-0.18, -0.66), "ha1": (-0.32, -0.70), "el2": (0.18, -0.66), "ha2": (0.32, -0.70),
              "kn1": (-0.10, -0.20), "ft1": (-0.16, -0.02), "kn2": (0.10, -0.20), "ft2": (0.16, -0.02)},
}
# Size of the figure (head top to feet) as a share of the picture height, by shot.
SHOT_HEIGHT = (("close-up", 0.80), ("close up", 0.80), ("wide", 0.40), ("aerial", 0.30), ("far", 0.36))
DEFAULT_HEIGHT = 0.58


LEAD_WORDS = re.compile(r"^(?:(?:on|in|at|of|by|for|to|into|onto|over|under|above|below|beside|near|with|from|and|"
                        r"behind|through|across|inside|outside|up|down|off|while|towards?|the way|upside down|happily|quickly|"
                        r"slowly|alone|together)\s+)+", re.I)
SHOT = re.compile(r"\b(?:shot|close-?up|close up|aerial|bird'?s[- ]eye)\b", re.I)
STICK_NOUN = re.compile(r"\b(?:(?:a|an|the|one|two|three|several|some|many|little|small|big|tall|happy|sad|"
                        r"tired|black|white|simple)\s+)*stick[- ]?(?:man|men|figures?|people|person)\b", re.I)


def _props(figure_phrase: str) -> list[str]:
    """The things a figure phrase mentions besides the stickman and what it does, kept for the
    place: "a black stickman sitting on a park bench feeding pigeons" -> a park bench, pigeons."""
    rest = STICK_NOUN.sub(",", figure_phrase)
    rest = re.sub(r"\b[A-Za-z]+ing\b|\b(?:is|are|was|were|who|that|his|her|their)\b", ",", rest)
    out = []
    for bit in rest.split(","):
        bit = LEAD_WORDS.sub("", " ".join(bit.split())).strip(" .")
        if bit and re.search(r"[A-Za-z]{3,}", bit) and not re.fullmatch(r"(?:upside down|alone|together|happily|quickly)", bit, re.I):
            out.append(bit)
    return out


def split_prompt(image_prompt: str) -> tuple[str, str]:
    """(the place, the stick figures) of an image prompt. Comma phrases that name a stickman go
    to the figures, with the shot ("full body shot") that sizes them; the things they mention
    (a bench, a bus) stay in the place, without the stickman and its action, so the model
    paints them but no person."""
    place, figures, shots = [], [], []
    for phrase in (p.strip() for p in (image_prompt or "").split(",")):
        if not phrase:
            continue
        if STICK_WORDS.search(phrase):
            figures.append(phrase)
            place.extend(_props(phrase))
        elif SHOT.search(phrase):
            shots.append(phrase)
        else:
            place.append(phrase)
    # The shot sizes the drawn figure; asked of the model ("full body shot") it paints a person.
    if figures:
        figures = shots + figures
    else:
        place = shots + place
    return ", ".join(place), ", ".join(figures)


def figure_key(figures: str) -> tuple[str | int, ...]:
    """Cache-key parts for the drawn figures: nothing when none are drawn."""
    return ("stickman", STICKMAN_RECIPE, figures) if figures else ()


def pose_for(text: str) -> str:
    return next((name for name, words in POSES if words.search(text)), "stand")


def count_for(text: str) -> int:
    if re.search(r"\bstick[- ]?(?:men|figures|people)\b", text, re.I):
        n = 2
    else:
        n = 1
    for word, k in COUNTS.items():
        if re.search(rf"\b{word}\b", text, re.I):
            n = max(n, k)
    return min(n, 3)


def figure_height(image_prompt: str) -> float:
    low = (image_prompt or "").lower()
    return next((h for word, h in SHOT_HEIGHT if word in low), DEFAULT_HEIGHT)


def _turn(joints: dict[str, tuple[float, float]], degrees: float) -> dict[str, tuple[float, float]]:
    """Rotate a pose about its hip (lying down, floating upside down)."""
    hx, hy = joints["hip"]
    a = math.radians(degrees)
    out = {k: (hx + (x - hx) * math.cos(a) - (y - hy) * math.sin(a), hy + (x - hx) * math.sin(a) + (y - hy) * math.cos(a))
           for k, (x, y) in joints.items()}
    # Keep the lowest point on the feet line.
    low = max(y for _, y in out.values())
    return {k: (x, y - low) for k, (x, y) in out.items()}


def _draw_one(draw: ImageDraw.ImageDraw, joints, foot_x: float, foot_y: float, size: float,
              mirror: bool, sad: bool, head_angle: float) -> None:
    def at(key):
        x, y = joints[key]
        return foot_x + (-x if mirror else x) * size, foot_y + y * size

    width = max(3, round(size * 0.035))
    bones = (("neck", "hip"), ("neck", "el1"), ("el1", "ha1"), ("neck", "el2"), ("el2", "ha2"),
             ("hip", "kn1"), ("kn1", "ft1"), ("hip", "kn2"), ("kn2", "ft2"))
    nx, ny = at("neck")
    r = HEAD_R * size
    hx, hy = nx + r * math.sin(head_angle), ny - r * math.cos(head_angle)
    # A white edge under the black line keeps the figure readable on a dark background.
    for colour, extra in (((255, 255, 255, 235), width * 0.9), ((20, 20, 20, 255), 0)):
        w = round(width + extra)
        for a, b in bones:
            draw.line([at(a), at(b)], fill=colour, width=w, joint="curve")
        for key in joints:
            if key == "neck" or key not in ("hip", "el1", "el2", "kn1", "kn2", "ha1", "ha2", "ft1", "ft2"):
                continue
            x, y = at(key)
            draw.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=colour)
        rr = r + w / 2
        draw.ellipse([hx - rr, hy - rr, hx + rr, hy + rr], fill=colour)
    draw.ellipse([hx - r + width / 2, hy - r + width / 2, hx + r - width / 2, hy + r - width / 2], fill=(255, 255, 255, 255))
    # Face: two dots and a mouth, looking the way the figure faces.
    look = -1 if mirror else 1
    eye = max(2, r * 0.13)
    for ex in (-0.28, 0.22):
        x, y = hx + (ex + 0.12) * look * r, hy - 0.12 * r
        draw.ellipse([x - eye, y - eye, x + eye, y + eye], fill=(20, 20, 20, 255))
    mx, my = hx + 0.06 * look * r, hy + 0.32 * r
    box = [mx - 0.34 * r, my - 0.22 * r, mx + 0.34 * r, my + 0.22 * r]
    if sad:
        draw.arc([box[0], box[1] + 0.2 * r, box[2], box[3] + 0.2 * r], 200, 340, fill=(20, 20, 20, 255), width=max(2, width // 2))
    else:
        draw.arc(box, 20, 160, fill=(20, 20, 20, 255), width=max(2, width // 2))


def draw_stickmen(img: Image.Image, figures: str) -> Image.Image:
    """Draw the stickmen `figures` describes ("a black stickman running for the bus") on the
    picture. An empty `figures` leaves the picture as it is."""
    if not STICK_WORDS.search(figures or ""):
        return img
    base = img.convert("RGB")
    W, H = base.size
    scale = 2
    layer = Image.new("RGBA", (W * scale, H * scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    pose = pose_for(figures)
    count = count_for(figures)
    sad = bool(SAD.search(figures))
    size = figure_height(figures) * H * scale
    if count > 1:
        size *= 0.85
    joints = POSE_JOINTS[pose]
    head_angle = 0.0
    if pose == "lie":
        joints, head_angle = _turn(joints, -90), -math.pi / 2
    elif pose == "fall":
        joints, head_angle = _turn(joints, 55), math.radians(55)
    elif pose == "float" and re.search(r"upside[- ]down", figures, re.I):
        joints, head_angle = _turn(joints, 180), math.pi
    feet_y = H * scale * (0.90 if pose != "float" else 0.62)
    if pose == "jump":
        feet_y -= size * 0.12
    spacing = size * (0.80 if pose == "sit" else 0.62)
    xs = [W * scale / 2 + (i - (count - 1) / 2) * spacing for i in range(count)]
    for i, x in enumerate(xs):
        # Standing figures face each other; moving ones all go the same way.
        mirror = count > 1 and i > 0 and pose not in ("walk", "run", "jump", "fall", "float", "lie")
        if pose not in ("float", "jump", "fall"):
            shadow_w, shadow_h = size * 0.24, size * 0.035
            draw.ellipse([x - shadow_w, feet_y - shadow_h, x + shadow_w, feet_y + shadow_h], fill=(0, 0, 0, 60))
        _draw_one(draw, joints, x, feet_y, size, mirror, sad, -head_angle if mirror else head_angle)
    layer = layer.resize((W, H), Image.LANCZOS)
    out = base.convert("RGBA")
    out.alpha_composite(layer)
    return out.convert("RGB")
