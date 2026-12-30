"""One folder per video under data/projects/<project_id>/. The folder is the source of
truth for files. Until the database tables arrive in M2, a small cache.json in the folder
remembers the content hash each generated file was made from."""

from __future__ import annotations

import hashlib
import json
import re
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from vidforge.config import Settings

PROJECT_FILE = "project.json"
CACHE_FILE = "cache.json"


def content_hash(*parts: object) -> str:
    """Stable hash of the inputs a generated file depends on."""
    blob = json.dumps([str(p) for p in parts], ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:24]


def file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:24]


def slugify(text: str, max_len: int = 48) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:max_len].rstrip("-") or "video"


@dataclass(frozen=True)
class Project:
    id: str
    dir: Path

    def audio(self, index: int) -> Path:
        return self.dir / "audio" / f"scene_{index:03d}.wav"

    def image(self, index: int) -> Path:
        return self.dir / "images" / f"scene_{index:03d}.png"

    def upscaled(self, index: int) -> Path:
        return self.dir / "upscaled" / f"scene_{index:03d}.png"

    def clip(self, index: int) -> Path:
        return self.dir / "clips" / f"scene_{index:03d}.mp4"

    def rel(self, path: Path) -> str:
        """Path relative to the project folder with forward slashes, as FFmpeg wants it."""
        return path.relative_to(self.dir).as_posix()

    @property
    def meta(self) -> dict:
        return json.loads((self.dir / PROJECT_FILE).read_text(encoding="utf-8"))

    @property
    def user(self) -> ImageUser | None:
        """Who the pictures count for; None for projects made from the terminal."""
        raw = self.meta.get("user")
        return ImageUser(raw["id"], raw.get("daily_images"), bool(raw.get("own_account"))) if raw else None


@dataclass(frozen=True)
class ImageUser:
    """The web app user a project belongs to, and how many pictures they may make per UTC day."""

    id: str
    daily_images: int | None = None  # None means no limit
    own_account: bool = False  # pictures are made on the user's own Cloudflare account


def new_project(settings: Settings, brand: str, topic: str, now: datetime | None = None) -> Project:
    now = now or datetime.now(timezone.utc)
    base = f"{now:%Y%m%d}-{slugify(topic)}"
    project_id, n = base, 1
    while (settings.projects_dir / project_id).exists():
        n += 1
        project_id = f"{base}-{n}"
    pdir = settings.projects_dir / project_id
    pdir.mkdir(parents=True)
    meta = {
        "id": project_id,
        "owner_id": settings.owner_id,
        "brand": brand,
        "topic": topic,
        "created_at": now.isoformat(),
    }
    (pdir / PROJECT_FILE).write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return Project(project_id, pdir)


def get_project(settings: Settings, project_id: str) -> Project:
    pdir = settings.projects_dir / project_id
    if not (pdir / PROJECT_FILE).exists():
        raise FileNotFoundError(f"No project {project_id!r} in {settings.projects_dir}")
    return Project(project_id, pdir)


class Cache:
    """Remembers which content hash produced each file, so a stage can skip work whose
    inputs have not changed. Safe to use from several threads."""

    def __init__(self, project: Project):
        self._project = project
        self._path = project.dir / CACHE_FILE
        self._lock = threading.Lock()
        self._data: dict[str, str] = (
            json.loads(self._path.read_text(encoding="utf-8")) if self._path.exists() else {}
        )

    def is_fresh(self, path: Path, key: str) -> bool:
        with self._lock:
            return path.exists() and self._data.get(self._project.rel(path)) == key

    def mark(self, path: Path, key: str) -> None:
        with self._lock:
            self._data[self._project.rel(path)] = key
            _write_atomic(self._path, json.dumps(self._data, indent=2, sort_keys=True))


def _write_atomic(path: Path, text: str, attempts: int = 20) -> None:
    """Write via a temp file and rename. On Windows the rename can be refused for a moment
    while antivirus or the indexer holds the old file, so it is retried; losing a cache
    entry would mean generating (and paying for) an image twice."""
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    for attempt in range(attempts):
        try:
            tmp.replace(path)
            return
        except PermissionError:
            if attempt == attempts - 1:
                raise
            time.sleep(0.05 * (attempt + 1))
