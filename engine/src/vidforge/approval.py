"""Gate 1. Only the owner approves a script; this exists as a CLI command and, later,
a button on the local web page. It is never exposed over the automation API."""

from __future__ import annotations

from datetime import datetime, timezone

from vidforge.lint import errors, lint_project
from vidforge.project import Project
from vidforge.script import Script, load_script, save_script


class ApprovalRefused(Exception):
    def __init__(self, reasons: list[str]):
        super().__init__("; ".join(reasons))
        self.reasons = reasons


class UnknownSources(Exception):
    pass


class NoReport(Exception):
    pass


def mark_from_report(project: Project) -> tuple[list[str], dict[str, list]]:
    """Mark checked only the sources the fact-check report found clean: supported, read from
    the source page itself, and still matching the script's claim and URL. Returns (newly
    checked ids, the report's groups) so the caller can list what is left to check by hand."""
    from vidforge.factcheck import load_report, sort_report

    script = load_script(project.dir)
    report = load_report(project.dir)
    if report is None:
        raise NoReport("there is no factcheck_report.json yet; run /fact-check first")
    if report.project_id != project.id:
        raise NoReport(f"factcheck_report.json is for {report.project_id}, not {project.id}")
    groups = sort_report(script, report)
    clean_ids = [src.id for src, _e, _w in groups["clean"]]
    newly, _already = mark_checked(project, clean_ids) if clean_ids else ([], [])
    return newly, groups


def unchecked_sources(project: Project) -> list:
    return [s for s in load_script(project.dir).sources if not s.checked]


def mark_checked(project: Project, ids: list[str]) -> tuple[list[str], list[str]]:
    """Set checked=true on exactly the listed source ids. Returns (newly checked, already
    checked). Unknown ids change nothing. Only the owner calls this, via `vf check`."""
    script = load_script(project.dir)
    by_id = {s.id: s for s in script.sources}
    wanted = list(dict.fromkeys(ids))  # keep order, drop repeats
    unknown = [i for i in wanted if i not in by_id]
    if unknown:
        raise UnknownSources(
            f"no source with id {', '.join(unknown)}; the script has {', '.join(by_id) or 'no sources'}"
        )
    newly = [i for i in wanted if not by_id[i].checked]
    already = [i for i in wanted if by_id[i].checked]
    for i in newly:
        by_id[i].checked = True
    if newly:
        save_script(project.dir, script)
    return newly, already


def approve(settings, project: Project) -> Script:
    script = load_script(project.dir)
    reasons = [str(issue) for issue in errors(lint_project(settings, project))]
    unchecked = [s.id for s in script.sources if not s.checked]
    if unchecked:
        reasons.append(f"sources not marked checked: {', '.join(unchecked)}")
    if reasons:
        raise ApprovalRefused(reasons)
    script.approval.approved = True
    script.approval.approved_at = datetime.now(timezone.utc)
    save_script(project.dir, script)
    return script
