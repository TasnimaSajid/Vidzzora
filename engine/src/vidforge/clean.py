"""`vf clean`: delete intermediates after a successful render, keeping the script, the
audio, the images and the final video."""

from __future__ import annotations

import json
import shutil
from dataclasses import dataclass

from vidforge.project import Project
from vidforge.qa import QA_FILE, folder_bytes

# Everything here can be rebuilt for free from what is kept.
INTERMEDIATE_DIRS = ("clips", "upscaled", "fonts", "music")
INTERMEDIATE_FILES = ("clips.txt", "narration.wav", "cache.tmp")


class CleanRefused(Exception):
    pass


@dataclass
class CleanResult:
    removed: list[str]
    freed_bytes: int
    kept_bytes: int


def qa_passed(project: Project) -> bool:
    path = project.dir / QA_FILE
    if not path.exists():
        return False
    try:
        return bool(json.loads(path.read_text(encoding="utf-8")).get("passed"))
    except (ValueError, OSError):
        return False


def clean(project: Project, force: bool = False) -> CleanResult:
    if not force:
        if not (project.dir / "final.mp4").exists():
            raise CleanRefused("there is no final.mp4 yet; nothing is cleaned before a successful render")
        if not qa_passed(project):
            raise CleanRefused("the last render did not pass QA; fix it first, or use --force")

    before = folder_bytes(project.dir)
    removed = []
    for name in INTERMEDIATE_DIRS:
        path = project.dir / name
        if path.is_dir():
            shutil.rmtree(path)
            removed.append(f"{name}/")
    for name in INTERMEDIATE_FILES:
        path = project.dir / name
        if path.is_file():
            path.unlink()
            removed.append(name)
    after = folder_bytes(project.dir)
    return CleanResult(removed=removed, freed_bytes=before - after, kept_bytes=after)
