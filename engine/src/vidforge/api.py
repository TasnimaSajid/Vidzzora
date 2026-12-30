"""The local automation API (`vf serve`). The Vidzzora web app drives the engine through it.

One job runs at a time, on a background thread, so every call returns at once. Every call
except /health needs the `X-VF-Token` header to match VF_API_TOKEN.

Approval over the API: the first spec kept approval to the terminal. The web app is the
owner's own screen, and its "Approve script" and "Accept images" buttons are pressed by the
signed-in owner, so this API accepts both. It stays bound to 127.0.0.1 behind the token.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import queue
import re
import shutil
import threading
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import ValidationError

from vidforge import __version__, image_accounts, state
from vidforge.config import FPS, Settings
from vidforge.project import PROJECT_FILE, Project, file_hash, get_project, new_project, _write_atomic
from vidforge.script import SCRIPT_FILE, Script, load_script, save_script

QUEUED, RUNNING, WAITING, DONE, FAILED = "queued", "running", "waiting_for_review", "done", "failed"
JOBS_FILE = "jobs.json"
VOICE_SAMPLE_TEXT = "Every story starts with a single question. Stay with me, and by the end you will know the answer."
PREVIEW_DIR = "previews"
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}$")
_PROGRESS_RE = re.compile(r"(\d+)/(\d+)")

# Share of the whole render each stage takes, for the progress bar.
STAGE_WEIGHTS = {
    "voice": 15, "images": 30, "upscale": 2, "review": 1, "captions": 2,
    "clips": 30, "assemble": 15, "package": 4, "qa": 1,
}


@dataclass
class Job:
    id: str
    project_id: str
    state: str = QUEUED
    stage: str = "queued"
    progress: int = 0
    error: str | None = None
    video_path: str | None = None
    thumbnail_path: str | None = None
    duration_s: float | None = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat(timespec="seconds"))


def stage_progress(stage: str, fraction: float = 0.0) -> int:
    """Percent done when `stage` is `fraction` (0 to 1) finished."""
    total = sum(STAGE_WEIGHTS.values())
    before = 0
    for name, weight in STAGE_WEIGHTS.items():
        if name == stage:
            return min(99, round((before + weight * max(0.0, min(1.0, fraction))) * 100 / total))
        before += weight
    return 0


def friendly_error(exc: Exception) -> str:
    """One plain sentence for the web app. Terminal instructions are cut off."""
    text = " ".join(str(exc).split()) or type(exc).__name__
    text = re.split(r"\s*(Run `vf|run: vf|Re-run with)", text)[0].rstrip(" ;,.") + "."
    return text[:600]


class JobManager:
    """A single worker thread that runs renders and image regenerations in order."""

    def __init__(self, settings: Settings, *, fake: bool = False, start: bool = True):
        self.settings = settings
        self.fake = fake
        self._lock = threading.Lock()
        self._queue: queue.Queue = queue.Queue()
        self._jobs: dict[str, Job] = {}
        self._regens: dict[tuple[str, int], dict] = {}
        self._path = settings.data_dir / JOBS_FILE
        self._load()
        if start:
            threading.Thread(target=self._work, name="vf-worker", daemon=True).start()

    # ----- persistence -----
    def _load(self) -> None:
        if not self._path.exists():
            return
        try:
            rows = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        for row in rows:
            job = Job(**row)
            if job.state in (QUEUED, RUNNING):
                # The process stopped mid-render. Finished work is cached, so a new run is cheap.
                job.state, job.error = FAILED, "The engine was restarted during this render. Start it again; finished work is kept."
            self._jobs[job.id] = job
        self._save()

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        rows = [asdict(j) for j in list(self._jobs.values())[-500:]]
        # Retried, because a sync program on Windows can hold the file for a moment.
        _write_atomic(self._path, json.dumps(rows, indent=1))

    def _update(self, job: Job, **fields) -> None:
        with self._lock:
            for key, value in fields.items():
                setattr(job, key, value)
            self._save()

    # ----- queries -----
    def get(self, job_id: str) -> Job | None:
        return self._jobs.get(job_id)

    def latest_for(self, project_id: str) -> Job | None:
        jobs = [j for j in self._jobs.values() if j.project_id == project_id]
        return jobs[-1] if jobs else None

    def regen_state(self, project_id: str, index: int) -> dict | None:
        return self._regens.get((project_id, index))

    def busy(self, project_id: str) -> bool:
        job = self.latest_for(project_id)
        return job is not None and job.state in (QUEUED, RUNNING)

    def drawing(self, project_id: str) -> bool:
        """True while one of its pictures is being made again."""
        return any(p == project_id and r["state"] in (QUEUED, RUNNING) for (p, _), r in list(self._regens.items()))

    def forget(self, project_id: str) -> None:
        with self._lock:
            self._jobs = {k: j for k, j in self._jobs.items() if j.project_id != project_id}
            self._regens = {k: r for k, r in self._regens.items() if k[0] != project_id}
            self._save()

    # ----- commands -----
    def submit(self, project_id: str) -> Job:
        with self._lock:
            current = self.latest_for(project_id)
            if current is not None and current.state in (QUEUED, RUNNING):
                return current
            job = Job(id=uuid.uuid4().hex, project_id=project_id)
            self._jobs[job.id] = job
            self._save()
        self._queue.put(("run", job.id))
        return job

    def resume(self, job: Job) -> None:
        self._update(job, state=QUEUED, error=None)
        self._queue.put(("run", job.id))

    def regen(self, project_id: str, index: int, prompt: str | None) -> None:
        self._regens[(project_id, index)] = {"state": QUEUED, "error": None}
        self._queue.put(("regen", project_id, index, prompt))

    # ----- the worker -----
    def _work(self) -> None:
        while True:
            task = self._queue.get()
            try:
                if task[0] == "run":
                    self.run_job(self._jobs[task[1]])
                else:
                    self.run_regen(*task[1:])
            except Exception:  # noqa: BLE001 - the worker must survive anything
                pass
            finally:
                self._queue.task_done()

    def run_job(self, job: Job) -> None:
        from vidforge.pipeline import PipelinePaused
        from vidforge.pipeline.review import ReviewNeeded
        from vidforge.pipeline.runner import STAGE_NAMES, run_pipeline

        self._update(job, state=RUNNING, stage="voice", progress=max(job.progress, 1))

        def log(line: str) -> None:
            text = line.strip()
            name = text.split(":")[0].split(" ")[0]
            if name in STAGE_NAMES:
                stage = name
                found = _PROGRESS_RE.search(text) if ":" in text else None
                fraction = int(found.group(1)) / max(int(found.group(2)), 1) if found else 0.0
                # Cached stages replay quickly on a resumed run; the bar never moves backwards.
                self._update(job, stage=stage, progress=max(job.progress, stage_progress(stage, fraction)))

        try:
            ctx = run_pipeline(self.settings, job.project_id, fake=self.fake, log=log)
        except ReviewNeeded:
            self._update(job, state=WAITING, stage="review", progress=stage_progress("review", 1.0))
            return
        except PipelinePaused as exc:
            self._update(job, state=FAILED, error="Paused: " + friendly_error(exc))
            return
        except Exception as exc:  # noqa: BLE001 - every failure becomes a job error
            self._update(job, state=FAILED, error=friendly_error(exc))
            return
        pdir = ctx.project.dir
        thumb = pdir / "upload" / "thumbnail_1.png"
        from vidforge.timeline import load_timeline

        self._update(
            job, state=DONE, stage="qa", progress=100, error=None,
            video_path=str(pdir / "final.mp4"),
            thumbnail_path=str(thumb) if thumb.exists() else None,
            duration_s=round(sum(t.frames for t in load_timeline(pdir)) / FPS, 2),
        )

    def run_regen(self, project_id: str, index: int, prompt: str | None) -> None:
        from vidforge.regen import regen_image

        key = (project_id, index)
        self._regens[key] = {"state": RUNNING, "error": None}
        try:
            regen_image(self.settings, project_id, index, prompt=prompt, force=True, fake=self.fake, log=lambda _m: None)
        except Exception as exc:  # noqa: BLE001
            self._regens[key] = {"state": FAILED, "error": friendly_error(exc)}
            return
        self._regens.pop(key, None)


def create_app(settings: Settings, *, fake: bool = False, start_worker: bool = True) -> FastAPI:
    app = FastAPI(title="vidforge", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    jobs = JobManager(settings, fake=fake, start=start_worker)
    app.state.jobs = jobs
    expected = settings.api_token.get_secret_value() if settings.api_token else ""

    def auth(x_vf_token: str | None = Header(default=None)) -> None:
        if not expected:
            raise HTTPException(503, "VF_API_TOKEN is not set in the engine's .env")
        if not x_vf_token or not hmac.compare_digest(x_vf_token.encode(), expected.encode()):
            raise HTTPException(401, "missing or wrong X-VF-Token")

    def project(project_id: str) -> Project:
        if not _ID_RE.match(project_id):
            raise HTTPException(404, "no such project")
        try:
            return get_project(settings, project_id)
        except FileNotFoundError as exc:
            raise HTTPException(404, "no such project") from exc

    def script_of(p: Project) -> Script:
        try:
            return load_script(p.dir)
        except FileNotFoundError as exc:
            raise HTTPException(409, "this project has no script yet") from exc

    @app.exception_handler(HTTPException)
    async def _http_error(_request, exc: HTTPException):
        return JSONResponse({"error": exc.detail}, status_code=exc.status_code)

    v1 = "/api/v1"

    @app.get(f"{v1}/health")
    def health():
        from vidforge.pipeline.images import provider_name  # noqa: F401 - import check only

        return {"status": "ok", "version": __version__, "image_provider": "fake_image" if fake else settings.image_provider}

    @app.post(f"{v1}/projects", status_code=201, dependencies=[Depends(auth)])
    def create_project(body: dict = Body(...)):
        brand, topic = str(body.get("brand") or "").strip(), str(body.get("topic") or "").strip()
        if not brand or not topic:
            raise HTTPException(422, "brand and topic are required")
        if not re.match(r"^[a-z0-9][a-z0-9-]{0,60}$", brand):
            raise HTTPException(422, "brand must be lower-case letters, digits and dashes")
        p = new_project(settings, brand, topic[:300])
        state.register_project(settings, p)
        return {"id": p.id}

    @app.get(f"{v1}/projects/{{project_id}}", dependencies=[Depends(auth)])
    def get_one(project_id: str):
        p = project(project_id)
        job = jobs.latest_for(p.id)
        return {"id": p.id, **p.meta, "has_script": (p.dir / SCRIPT_FILE).exists(), "job": asdict(job) if job else None}

    @app.delete(f"{v1}/projects/{{project_id}}", status_code=204, dependencies=[Depends(auth)])
    def delete_project(project_id: str):
        if not _ID_RE.match(project_id):
            raise HTTPException(404, "no such project")
        if jobs.busy(project_id) or jobs.drawing(project_id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        # A file that is still open stops this on Windows. The web app asks again a minute later.
        pdir = settings.projects_dir / project_id
        if pdir.exists():
            try:
                shutil.rmtree(pdir)
            except OSError as exc:
                raise HTTPException(409, "some of the files are still in use; try again in a minute") from exc
        state.forget_project(settings, project_id)
        jobs.forget(project_id)

    @app.put(f"{v1}/projects/{{project_id}}/script", dependencies=[Depends(auth)])
    def put_script(project_id: str, body: dict = Body(...)):
        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        raw = body.get("script") if isinstance(body.get("script"), dict) else body
        raw = {k: v for k, v in raw.items() if k not in ("approval", "style")}
        try:
            script = Script.model_validate(raw)
        except ValidationError as exc:
            first = exc.errors()[0]
            where = ".".join(str(x) for x in first["loc"])
            raise HTTPException(422, f"script is not valid: {where}: {first['msg']}") from exc
        save_script(p.dir, script)  # a new script is never approved
        style = body.get("style") if isinstance(body.get("style"), dict) else {}
        meta = p.meta
        # "source" marks the project as web-app driven even when no look or voice was sent.
        meta["style"] = {"source": "api", **{k: str(style[k])[:600] for k in ("voice_id", "image_style") if style.get(k)}}
        # "supplied": the user's own recordings. "cloned": read before in a copy of their voice.
        if style.get("voice_source") in ("supplied", "cloned"):
            meta["voice_source"] = style["voice_source"]
        else:
            meta.pop("voice_source", None)
        # Whose pictures these are. Everyone shares one image account, so the app sends each
        # user's own daily limit and the engine counts it (vidforge.quota).
        user = body.get("user")
        if isinstance(user, dict) and user.get("id"):
            limit = user.get("daily_images")
            if limit is not None and (isinstance(limit, bool) or not isinstance(limit, int) or limit < 0):
                raise HTTPException(422, "user.daily_images must be a whole number, or null for no limit")
            meta["user"] = {
                "id": str(user["id"])[:80], "daily_images": limit, "own_account": user.get("own_account") is True,
            }
        else:
            meta.pop("user", None)
        (p.dir / PROJECT_FILE).write_text(json.dumps(meta, indent=2), encoding="utf-8")
        return {"id": p.id, "scenes": len(script.scenes), "words": script.word_count}

    # ----- a user's own Cloudflare account (kept in memory only) -----

    @app.put(f"{v1}/users/{{user_id}}/image-account", status_code=204, dependencies=[Depends(auth)])
    def put_image_account(user_id: str, body: dict = Body(...)):
        account_id, token = str(body.get("account_id") or ""), str(body.get("token") or "")
        if not re.fullmatch(r"[0-9a-f]{32}", account_id) or not token:
            raise HTTPException(422, "account_id must be a Cloudflare account ID, and token is required")
        image_accounts.put(user_id, account_id, token)

    @app.delete(f"{v1}/users/{{user_id}}/image-account", status_code=204, dependencies=[Depends(auth)])
    def delete_image_account(user_id: str):
        image_accounts.remove(user_id)

    @app.post(f"{v1}/projects/{{project_id}}/approve", dependencies=[Depends(auth)])
    def approve(project_id: str):
        p = project(project_id)
        script = script_of(p)
        script.approval.approved = True
        script.approval.approved_at = datetime.now(timezone.utc)
        save_script(p.dir, script)
        return {"id": p.id, "approved": True}

    @app.post(f"{v1}/projects/{{project_id}}/run", status_code=202, dependencies=[Depends(auth)])
    def run(project_id: str):
        p = project(project_id)
        if not script_of(p).approval.approved:
            raise HTTPException(409, "the script is not approved")
        job = jobs.submit(p.id)
        return {"job_id": job.id, "state": job.state}

    @app.get(f"{v1}/jobs/{{job_id}}", dependencies=[Depends(auth)])
    def job_status(job_id: str):
        job = jobs.get(job_id)
        if job is None:
            raise HTTPException(404, "no such job")
        return asdict(job)

    @app.post(f"{v1}/projects/{{project_id}}/accept-images", dependencies=[Depends(auth)])
    def accept_images(project_id: str):
        from vidforge import review
        from vidforge.pipeline.runner import make_context

        p = project(project_id)
        if not script_of(p).approval.approved:
            raise HTTPException(409, "the script is not approved")
        if any(v["state"] in (QUEUED, RUNNING) for (pid, _i), v in list(jobs._regens.items()) if pid == p.id):
            raise HTTPException(409, "an image is still being made again; wait for it")
        ctx = make_context(settings, p.id, fake=fake, log=lambda _m: None)
        try:
            review.accept(ctx)
        except review.ImagesMissing as exc:
            raise HTTPException(409, str(exc)) from exc
        job = jobs.latest_for(p.id)
        if job is None or job.state in (DONE, FAILED):
            job = jobs.submit(p.id)
        elif job.state == WAITING:
            jobs.resume(job)
        return {"job_id": job.id, "state": job.state}

    @app.get(f"{v1}/projects/{{project_id}}/scenes", dependencies=[Depends(auth)])
    def scenes(project_id: str):
        from vidforge.pipeline import images as images_stage
        from vidforge.pipeline.runner import make_context

        p = project(project_id)
        script = script_of(p)
        ctx = make_context(settings, p.id, fake=fake, log=lambda _m: None)
        out = []
        for scene in script.scenes:
            image = p.image(scene.index)
            regen = jobs.regen_state(p.id, scene.index)
            out.append({
                "index": scene.index,
                "has_image": image.exists(),
                "version": file_hash(image)[:12] if image.exists() else None,
                "regenerations": state.regen_count(settings, p.id, scene.index),
                "drawn_locally": images_stage.card_key(ctx, scene) is not None,
                "regenerating": bool(regen and regen["state"] in (QUEUED, RUNNING)),
                "error": regen["error"] if regen and regen["state"] == FAILED else None,
            })
        return {"scenes": out}

    @app.post(f"{v1}/projects/{{project_id}}/scenes/{{index}}/regen", status_code=202, dependencies=[Depends(auth)])
    def regen(project_id: str, index: int, body: dict = Body(default={})):
        p = project(project_id)
        script = script_of(p)
        if not script.approval.approved:
            raise HTTPException(409, "the script is not approved")
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; images can be changed at the review step")
        if not any(s.index == index for s in script.scenes):
            raise HTTPException(404, f"there is no scene {index}")
        current = jobs.regen_state(p.id, index)
        if current and current["state"] in (QUEUED, RUNNING):
            return {"state": current["state"]}
        prompt = body.get("prompt")
        prompt = " ".join(str(prompt).split())[:1000] if prompt else None
        jobs.regen(p.id, index, prompt or None)
        return {"state": QUEUED}

    # ----- what a finished video needs to be posted -----

    def context(p: Project):
        from vidforge.pipeline.runner import make_context

        script_of(p)
        return make_context(settings, p.id, fake=fake, log=lambda _m: None)

    def timings(p: Project):
        from vidforge.timeline import load_timeline

        try:
            return load_timeline(p.dir)
        except FileNotFoundError as exc:
            raise HTTPException(409, "this video has not been made yet") from exc

    @app.get(f"{v1}/projects/{{project_id}}/publish-info", dependencies=[Depends(auth)])
    def publish_info(project_id: str):
        """When each scene starts in the finished video, and the credit its music needs."""
        from vidforge.pipeline.package import music_credit

        p = project(project_id)
        rows = timings(p)
        return {
            "scenes": [{"index": t.index, "start_s": round(t.start_s, 2)} for t in rows],
            "duration_s": round(sum(t.frames for t in rows) / FPS, 2),
            "music_credit": music_credit(context(p)),
        }

    @app.post(f"{v1}/projects/{{project_id}}/thumbnail-text", dependencies=[Depends(auth)])
    def thumbnail_text(project_id: str, body: dict = Body(...)):
        from vidforge.pipeline.package import change_text

        text = " ".join(str(body.get("text") or "").split())[:60]
        if not text:
            raise HTTPException(422, "text is required")
        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        return {"thumbnails": change_text(context(p), text)}

    @app.get(f"{v1}/projects/{{project_id}}/thumbnail-pictures", dependencies=[Depends(auth)])
    def thumbnail_pictures(project_id: str):
        """Which of the three thumbnails carry the owner's own picture."""
        from vidforge.pipeline.package import own_pictures

        return {"own": own_pictures(context(project(project_id)))}

    @app.put(f"{v1}/projects/{{project_id}}/thumbnail-picture/{{n}}", dependencies=[Depends(auth)])
    async def thumbnail_picture_put(project_id: str, n: int, request: Request, text: str = Query(..., min_length=1, max_length=200)):
        """The owner's own picture for thumbnail `n`. Free: nothing is asked of an image model."""
        from vidforge.pipeline.package import set_own_picture

        if n not in (1, 2, 3):
            raise HTTPException(404, "thumbnails are numbered 1 to 3")
        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        data = await request.body()
        if not data or len(data) > 12 * 1024 * 1024:
            raise HTTPException(422, "send one picture of at most 12 MB")
        try:
            await asyncio.to_thread(set_own_picture, context(p), n, data, " ".join(text.split())[:60])
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {"thumbnail": n, "own": True}

    @app.delete(f"{v1}/projects/{{project_id}}/thumbnail-picture/{{n}}", dependencies=[Depends(auth)])
    def thumbnail_picture_delete(project_id: str, n: int, text: str = Query(..., min_length=1, max_length=200)):
        from vidforge.pipeline.package import remove_own_picture

        if n not in (1, 2, 3):
            raise HTTPException(404, "thumbnails are numbered 1 to 3")
        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        return {"thumbnail": n, "own": False, "removed": remove_own_picture(context(p), n, " ".join(text.split())[:60])}

    @app.get(f"{v1}/projects/{{project_id}}/files/captions", dependencies=[Depends(auth)])
    def captions_file(project_id: str):
        from vidforge.render.captions import build_cues, render_srt

        p = project(project_id)
        scenes, rows = script_of(p).scenes, timings(p)
        if len(scenes) != len(rows):
            raise HTTPException(409, "the script changed after this video was made; render it again")
        return Response(render_srt(build_cues([s.narration for s in scenes], rows)), media_type="application/x-subrip")

    # ----- a short sample of a built-in narrator, for the voice picker -----

    @app.get(f"{v1}/voices/{{voice_id}}/sample", dependencies=[Depends(auth)])
    def voice_sample(voice_id: str):
        from vidforge.providers import get_tts

        if not re.match(r"^[a-z]{2}_[a-z]{2,20}$", voice_id):
            raise HTTPException(404, "no such voice")
        out = settings.data_dir / "voice_samples" / f"{voice_id}.wav"
        if not out.is_file():
            out.parent.mkdir(parents=True, exist_ok=True)
            tts = get_tts("fake_tts" if fake else "kokoro_local", settings)
            try:
                tts.synthesize(VOICE_SAMPLE_TEXT, voice_id, 1.0, out)
            except Exception as exc:  # noqa: BLE001
                out.unlink(missing_ok=True)
                raise HTTPException(404, "that voice is not installed") from exc
        return FileResponse(out, media_type="audio/wav", headers={"Cache-Control": "public, max-age=86400"})

    # ----- the user's own voice, copied from a recording (vidforge.voice_clone) -----

    def _clone_error(exc: Exception) -> HTTPException:
        from vidforge.voice_clone import CloneUnavailable, NoSuchVoice

        if isinstance(exc, NoSuchVoice):
            return HTTPException(404, str(exc))
        if isinstance(exc, CloneUnavailable):
            return HTTPException(409, str(exc))
        return _audio_error(exc)

    @app.put(f"{v1}/clones/{{voice_id}}", dependencies=[Depends(auth)])
    async def clone_save(voice_id: str, request: Request):
        from vidforge import voice_clone

        data = await request.body()
        try:
            seconds = await asyncio.to_thread(voice_clone.save_voice, settings, voice_id, data)
        except Exception as exc:  # noqa: BLE001
            raise _clone_error(exc) from exc
        return {"seconds": seconds}

    @app.delete(f"{v1}/clones/{{voice_id}}", status_code=204, dependencies=[Depends(auth)])
    def clone_delete(voice_id: str):
        from vidforge import voice_clone

        try:
            voice_clone.delete_voice(settings, voice_id)
        except voice_clone.NoSuchVoice as exc:
            raise _clone_error(exc) from exc
        except OSError as exc:
            raise HTTPException(409, "the recording is in use; try again in a minute") from exc

    @app.get(f"{v1}/clones/{{voice_id}}/sample", dependencies=[Depends(auth)])
    def clone_sample(voice_id: str):
        """A fresh sentence in the user's voice, so they can hear how close it is."""
        import io

        import soundfile as sf

        from vidforge import voice_clone

        try:
            samples = voice_clone.read_aloud(settings, voice_id, voice_clone.SAMPLE_TEXT, fake=fake)
        except Exception as exc:  # noqa: BLE001
            raise _clone_error(exc) from exc
        out = io.BytesIO()
        sf.write(out, samples, voice_clone.SAMPLE_RATE, format="WAV", subtype="PCM_16")
        return Response(out.getvalue(), media_type="audio/wav", headers={"Cache-Control": "no-store"})

    @app.post(f"{v1}/projects/{{project_id}}/voice/{{index}}/speak", dependencies=[Depends(auth)])
    def voice_speak(project_id: str, index: int, body: dict = Body(...)):
        """Reads one scene in the user's voice. Takes about half as long as the audio lasts."""
        from vidforge import voice_clone

        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        if not 1 <= index <= 500:
            raise HTTPException(404, f"there is no scene {index}")
        text, voice_id, tag = (str(body.get(k) or "") for k in ("text", "voice_id", "tag"))
        if len(text) > 5000:
            raise HTTPException(422, "a scene can be at most 5000 characters")
        try:
            seconds = voice_clone.speak_scene(settings, p, index, voice_id, text, tag, fake=fake)
        except Exception as exc:  # noqa: BLE001
            raise _clone_error(exc) from exc
        return {"index": index, "seconds": seconds}

    # ----- narration the app supplies (the user's own recording) -----

    def _audio_error(exc: Exception) -> HTTPException:
        from vidforge.supplied_voice import SuppliedAudioError

        if isinstance(exc, SuppliedAudioError):
            return HTTPException(422, str(exc))
        return HTTPException(500, "the audio could not be saved: " + friendly_error(exc))

    @app.get(f"{v1}/projects/{{project_id}}/voice", dependencies=[Depends(auth)])
    def voice_list(project_id: str, kind: Literal["recording", "clone"] = "recording"):
        from vidforge import supplied_voice

        p = project(project_id)
        if not jobs.busy(p.id):
            supplied_voice.move_old_clones(p)
        return {"scenes": supplied_voice.listing(p, kind)}

    @app.put(f"{v1}/projects/{{project_id}}/voice/{{index}}", dependencies=[Depends(auth)])
    async def voice_put(project_id: str, index: int, request: Request, tag: str = Query(default="", max_length=120)):
        from vidforge import supplied_voice

        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        if not 1 <= index <= 500:
            raise HTTPException(404, f"there is no scene {index}")
        data = await request.body()
        try:
            seconds = await asyncio.to_thread(supplied_voice.save_scene, settings.ffmpeg, p, index, data, tag)
        except Exception as exc:  # noqa: BLE001
            raise _audio_error(exc) from exc
        return {"index": index, "seconds": seconds}

    @app.post(f"{v1}/projects/{{project_id}}/voice/split", dependencies=[Depends(auth)])
    async def voice_split(project_id: str, request: Request, indexes: str = Query(...), tags: str = Query(default="")):
        from vidforge import supplied_voice

        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        try:
            numbers = [int(x) for x in indexes.split(",") if x.strip()]
        except ValueError as exc:
            raise HTTPException(422, "indexes must be scene numbers separated by commas") from exc
        if not numbers or len(numbers) > 500:
            raise HTTPException(422, "indexes must name between 1 and 500 scenes")
        tag_list = (tags.split(",") + [""] * len(numbers))[: len(numbers)]
        data = await request.body()
        try:
            pieces = await asyncio.to_thread(supplied_voice.save_split, settings.ffmpeg, p, numbers, data, tag_list)
        except Exception as exc:  # noqa: BLE001
            raise _audio_error(exc) from exc
        return {"scenes": pieces}

    @app.delete(f"{v1}/projects/{{project_id}}/voice/{{index}}", dependencies=[Depends(auth)])
    def voice_delete(project_id: str, index: int):
        from vidforge import supplied_voice

        p = project(project_id)
        if jobs.busy(p.id):
            raise HTTPException(409, "this project is rendering; wait for it to stop")
        supplied_voice.remove(p, index)
        return {"index": index, "removed": True}

    @app.get(f"{v1}/projects/{{project_id}}/files/voice/{{index}}", dependencies=[Depends(auth)])
    def voice_file(project_id: str, index: int, kind: Literal["recording", "clone"] = "recording"):
        from vidforge import supplied_voice

        return _file(supplied_voice.scene_file(project(project_id), index, kind), "audio/wav")

    def _file(path: Path, media_type: str) -> FileResponse:
        if not path.is_file():
            raise HTTPException(404, "that file has not been made yet")
        return FileResponse(path, media_type=media_type, headers={"Cache-Control": "private, max-age=0, must-revalidate"})

    @app.get(f"{v1}/projects/{{project_id}}/files/scene/{{index}}", dependencies=[Depends(auth)])
    def scene_image(project_id: str, index: int, w: int | None = Query(default=None, ge=64, le=1920)):
        p = project(project_id)
        image = p.image(index)
        if w is None or not image.is_file():
            return _file(image, "image/png")
        from PIL import Image

        preview = p.dir / PREVIEW_DIR / f"scene_{index:03d}_{w}_{file_hash(image)[:12]}.jpg"
        if not preview.exists():
            preview.parent.mkdir(exist_ok=True)
            for old in preview.parent.glob(f"scene_{index:03d}_{w}_*.jpg"):
                old.unlink(missing_ok=True)
            with Image.open(image) as img:
                img = img.convert("RGB")
                img.thumbnail((w, w * 4))
                img.save(preview, "JPEG", quality=82)
        return _file(preview, "image/jpeg")

    @app.get(f"{v1}/projects/{{project_id}}/files/video", dependencies=[Depends(auth)])
    def video(project_id: str):
        return _file(project(project_id).dir / "final.mp4", "video/mp4")

    @app.get(f"{v1}/projects/{{project_id}}/files/thumbnail/{{n}}", dependencies=[Depends(auth)])
    def thumbnail(project_id: str, n: int):
        if n not in (1, 2, 3):
            raise HTTPException(404, "thumbnails are numbered 1 to 3")
        return _file(project(project_id).dir / "upload" / f"thumbnail_{n}.png", "image/png")

    return app


def serve(settings: Settings, *, fake: bool = False) -> None:
    import uvicorn

    if not settings.api_token:
        raise SystemExit("Set VF_API_TOKEN in the engine's .env first (any long random text).")
    uvicorn.run(create_app(settings, fake=fake), host=settings.api_host, port=settings.api_port, log_level="warning")
