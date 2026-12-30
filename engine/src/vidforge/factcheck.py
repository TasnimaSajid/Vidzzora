"""factcheck_report.json: what /fact-check found for every source, in a fixed schema.

The skill writes the file; the tool validates it, shows it in the review report and uses it for
`vf check --from-report`. A report entry only counts while it still matches the script: if the
claim or URL changed after the check, the entry is stale and ignored.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from vidforge.project import content_hash
from vidforge.script import Script, Source

REPORT_FILE = "factcheck_report.json"

Verdict = Literal["supported", "partly", "not_supported", "unreachable"]
# How the checker read the source. Only "opened" counts as directly opened.
HowVerified = Literal["opened", "search_snippet", "other_source", "not_opened"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FactcheckEntry(_Strict):
    id: str
    claim_key: str  # content_hash of the claim and URL that were checked
    verdict: Verdict
    how_verified: HowVerified
    source_says: str = Field(max_length=600)  # a short paraphrase, or one quote under 15 words
    scenes: list[int] = Field(default_factory=list)
    suggestion: str = ""


class FactcheckReport(_Strict):
    project_id: str
    checked_at: datetime
    checker: str = "/fact-check"
    entries: list[FactcheckEntry]
    unsourced: list[str] = Field(default_factory=list)  # facts in the narration that cite nothing


def claim_key(source: Source) -> str:
    return content_hash("claim", source.claim, source.url)


def load_report(project_dir: Path) -> FactcheckReport | None:
    path = project_dir / REPORT_FILE
    if not path.exists():
        return None
    return FactcheckReport.model_validate_json(path.read_text(encoding="utf-8"))


def save_report(project_dir: Path, report: FactcheckReport) -> None:
    (project_dir / REPORT_FILE).write_text(report.model_dump_json(indent=2), encoding="utf-8")


def is_clean(entry: FactcheckEntry) -> bool:
    """A clean match: the source supports the claim and the checker opened it directly."""
    return entry.verdict == "supported" and entry.how_verified == "opened"


def sort_report(script: Script, report: FactcheckReport | None) -> dict[str, list]:
    """Group the script's sources: clean, flagged (with the reason), stale and missing."""
    entries = {e.id: e for e in report.entries} if report else {}
    groups: dict[str, list] = {"clean": [], "flagged": [], "stale": [], "missing": []}
    for src in script.sources:
        entry = entries.get(src.id)
        if entry is None:
            groups["missing"].append((src, None, "not in the fact-check report"))
        elif entry.claim_key != claim_key(src):
            groups["stale"].append((src, entry, "claim or URL changed after the fact-check"))
        elif is_clean(entry):
            groups["clean"].append((src, entry, ""))
        else:
            why = []
            if entry.verdict != "supported":
                why.append(entry.verdict.replace("_", " "))
            if entry.how_verified != "opened":
                why.append(f"source {entry.how_verified.replace('_', ' ')}")
            groups["flagged"].append((src, entry, ", ".join(why)))
    return groups


def template(script: Script, project_id: str) -> dict:
    """A skeleton for the skill to fill in, with the claim keys already computed."""
    used: dict[str, list[int]] = {}
    for scene in script.scenes:
        for c in scene.claims:
            used.setdefault(c, []).append(scene.index)
    return {
        "project_id": project_id,
        "checked_at": "<ISO timestamp>",
        "checker": "/fact-check",
        "entries": [
            {
                "id": s.id,
                "claim_key": claim_key(s),
                "verdict": "<supported|partly|not_supported|unreachable>",
                "how_verified": "<opened|search_snippet|other_source|not_opened>",
                "source_says": "<short paraphrase>",
                "scenes": used.get(s.id, []),
                "suggestion": "",
            }
            for s in script.sources
        ],
        "unsourced": [],
    }


def template_json(script: Script, project_id: str) -> str:
    return json.dumps(template(script, project_id), indent=2)
