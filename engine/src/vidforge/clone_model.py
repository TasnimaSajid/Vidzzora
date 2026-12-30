"""Downloads the voice-cloning model (Pocket TTS, about 95 MB) into a folder, once.

    python clone_model.py models/pocket-tts

Only the standard library, so the setup scripts can run it before anything is installed.

The model is Pocket TTS by Kyutai, licensed CC BY 4.0 (free, also for commercial use, with
credit), in the ONNX form published by the sherpa-onnx project. Kyutai does not allow it to be
used for copying a voice without that person's consent.
"""

from __future__ import annotations

import hashlib
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

NAME = "sherpa-onnx-pocket-tts-int8-2026-01-26"
URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/{NAME}.tar.bz2"
SHA256 = "f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293"
FILES = (
    "lm_flow.int8.onnx", "lm_main.int8.onnx", "encoder.onnx", "decoder.int8.onnx",
    "text_conditioner.onnx", "vocab.json", "token_scores.json",
)


def is_installed(folder: Path) -> bool:
    return all((folder / name).is_file() for name in FILES)


def install(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    # Beside the target, so the finished files can be moved into place in one step each.
    with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
        archive = Path(tmp) / "model.tar.bz2"
        digest = hashlib.sha256()
        with urllib.request.urlopen(URL, timeout=60) as res, archive.open("wb") as out:
            while chunk := res.read(1 << 20):
                digest.update(chunk)
                out.write(chunk)
        if digest.hexdigest() != SHA256:
            raise OSError("the downloaded voice-cloning model is damaged or was changed")
        with tarfile.open(archive, "r:bz2") as tar:
            for name in (*FILES, "LICENSE"):
                source = tar.extractfile(f"{NAME}/{name}")
                if source is None:
                    raise OSError(f"{name} is missing from the voice-cloning model")
                part = Path(tmp) / name
                with source, part.open("wb") as out:
                    shutil.copyfileobj(source, out)
                part.replace(folder / name)


if __name__ == "__main__":
    target = Path(sys.argv[1]).resolve()
    if is_installed(target):
        print("   voice-cloning model already here")
    else:
        print("   downloading the voice-cloning model (about 95 MB) ...", flush=True)
        try:
            install(target)
        except (OSError, tarfile.TarError, KeyError) as exc:
            sys.exit(f"   The voice-cloning model could not be installed: {exc}")
        print("   voice-cloning model saved")
