from __future__ import annotations

from PIL import Image


def fit_to(img: Image.Image, width: int, height: int) -> Image.Image:
    """Centre-crop to the target aspect ratio, then resize with Lanczos."""
    src_w, src_h = img.size
    target = width / height
    if src_w / src_h > target:  # too wide: trim the sides
        crop_w = round(src_h * target)
        left = (src_w - crop_w) // 2
        img = img.crop((left, 0, left + crop_w, src_h))
    elif src_w / src_h < target:  # too tall: trim top and bottom
        crop_h = round(src_w / target)
        top = (src_h - crop_h) // 2
        img = img.crop((0, top, src_w, top + crop_h))
    if img.size != (width, height):
        img = img.resize((width, height), Image.Resampling.LANCZOS)
    return img
