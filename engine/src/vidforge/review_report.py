"""review_report.html: every check for one video in one page, flagged items first.

M7 fills the script section (fact-check, copying, lint). M8 adds the media sections.
"""

from __future__ import annotations

import html
from datetime import datetime, timezone

from vidforge.copycheck import fetch_index
from vidforge.factcheck import load_report, sort_report
from vidforge.lint import ERROR, lint_project
from vidforge.project import Project
from vidforge.script import load_script

REPORT_FILE = "review_report.html"


def _e(text) -> str:
    return html.escape(str(text))


def script_section(settings, project: Project) -> tuple[str, int]:
    """HTML for the script checks and the number of flagged items."""
    script = load_script(project.dir)
    report = load_report(project.dir)
    groups = sort_report(script, report)
    issues = lint_project(settings, project)
    fetched = {r["id"]: r for r in fetch_index(project.dir)}

    rows_flagged, rows_clean = [], []
    for label in ("flagged", "stale", "missing"):
        for src, entry, why in groups[label]:
            says = _e(entry.source_says) if entry else ""
            tip = _e(entry.suggestion) if entry and entry.suggestion else ""
            rows_flagged.append(
                f"<tr class=flag><td>{_e(src.id)}</td><td>{_e(why)}</td><td>{_e(src.claim)}</td>"
                f"<td>{says}{'<br><i>' + tip + '</i>' if tip else ''}</td>"
                f"<td><a href=\"{_e(src.url)}\">open</a></td><td>{'yes' if src.checked else 'no'}</td></tr>"
            )
    for src, entry, _why in groups["clean"]:
        rows_clean.append(
            f"<tr><td>{_e(src.id)}</td><td>supported, opened</td><td>{_e(src.claim)}</td>"
            f"<td>{_e(entry.source_says)}</td><td><a href=\"{_e(src.url)}\">open</a></td>"
            f"<td>{'yes' if src.checked else 'no'}</td></tr>"
        )
    lint_rows = [
        f"<tr class={'flag' if i.severity == ERROR else 'warn'}><td>{_e(i.rule)}</td>"
        f"<td>{'' if i.scene is None else i.scene}</td><td>{_e(i.severity)}</td><td>{_e(i.message)}</td></tr>"
        for i in sorted(issues, key=lambda i: (i.severity != ERROR, i.rule))
    ]
    blocked = [r for r in fetched.values() if r["status"] != "ok"]
    unsourced = report.unsourced if report else []

    flagged = len(rows_flagged) + sum(1 for i in issues if i.severity == ERROR) + len(unsourced)
    head = "<tr><th>id</th><th>why</th><th>claim</th><th>what the source says</th><th></th><th>checked</th></tr>"
    parts = [f"<h2>Script <span class=count>{flagged} to look at</span></h2>"]
    if report is None:
        parts.append("<p class=flag>No fact-check report yet.</p>")
    else:
        parts.append(f"<p class=meta>Fact-checked {report.checked_at:%Y-%m-%d %H:%M} by {_e(report.checker)}.</p>")
    parts.append("<h3>Claims to check by hand</h3>")
    parts.append(f"<table>{head}{''.join(rows_flagged)}</table>" if rows_flagged else "<p>None.</p>")
    if unsourced:
        parts.append("<h3>Facts in the narration with no source</h3><ul>"
                     + "".join(f"<li class=flag>{_e(u)}</li>" for u in unsourced) + "</ul>")
    parts.append("<h3>Lint and wording</h3>")
    parts.append("<table><tr><th>rule</th><th>scene</th><th></th><th>detail</th></tr>" + "".join(lint_rows) + "</table>"
                 if lint_rows else "<p>No lint problems.</p>")
    if blocked:
        parts.append("<p class=warn>Not compared for copying (could not fetch): "
                     + ", ".join(f"{_e(r['id'])} ({_e(r['detail'])})" for r in blocked) + "</p>")
    elif not fetched:
        parts.append("<p class=warn>Sources not fetched yet, so wording was not compared. Run "
                     f"<code>vf fetch-sources {_e(project.id)}</code>.</p>")
    parts.append(f"<details><summary>{len(rows_clean)} clean matches</summary>"
                 f"<table>{head}{''.join(rows_clean)}</table></details>")
    return "\n".join(parts), flagged


def build_report(settings, project: Project, extra_sections: list[tuple[str, int]] | None = None) -> int:
    """Write review_report.html. Returns the number of flagged items."""
    script_html, flagged = script_section(settings, project)
    sections = [(script_html, flagged), *(extra_sections or [])]
    total = sum(n for _h, n in sections)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review: {_e(project.id)}</title>
<style>
:root {{ --bg:#f7f5f0; --fg:#1d1d1b; --muted:#6b6a66; --card:#fff; --line:#e2dfd7; --flag:#b42318; --warn:#a65b00; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#161615; --fg:#ecebe6; --muted:#a3a29c; --card:#222220; --line:#34332f; --flag:#ff8a80; --warn:#f2a65a; }} }}
body {{ margin:0; padding:24px 16px 48px; background:var(--bg); color:var(--fg); font:15px/1.45 system-ui, "Segoe UI", sans-serif; }}
main {{ max-width:1200px; margin:0 auto; }}
h1 {{ font-size:22px; margin:0 0 4px; }} h2 {{ margin-top:28px; }} .count {{ font-size:14px; color:var(--flag); }}
table {{ width:100%; border-collapse:collapse; background:var(--card); margin:8px 0; }}
td, th {{ border:1px solid var(--line); padding:6px 8px; text-align:left; vertical-align:top; overflow-wrap:anywhere; }}
tr.flag td:first-child {{ border-left:4px solid var(--flag); }} tr.warn td:first-child {{ border-left:4px solid var(--warn); }}
.flag {{ color:var(--flag); }} .warn {{ color:var(--warn); }} .meta {{ color:var(--muted); }}
</style></head><body><main>
<h1>Review report: {_e(project.id)}</h1>
<p class=meta>{total} item(s) to look at. Made {stamp}. Checks never mark sources, approve or accept;
those stay your terminal commands (vf check, vf approve, vf accept-images).</p>
{''.join(h for h, _n in sections)}
</main></body></html>
"""
    (project.dir / REPORT_FILE).write_text(page, encoding="utf-8")
    return total
