"""Stage 10. Automatic checks on the finished render; writes qa_report.json."""

from __future__ import annotations

from vidforge.pipeline import PipelineError, RunContext
from vidforge.qa import FAIL, PASS, run_qa
from vidforge.timeline import load_timeline


class QAFailed(PipelineError):
    """The render finished but did not pass the automatic checks."""


def run(ctx: RunContext) -> None:
    ctx.require_approved()
    report = run_qa(ctx.settings, ctx.project, ctx.script, load_timeline(ctx.project.dir))
    report.write(ctx.project.dir)
    for check in report.checks:
        mark = {PASS: "ok  ", FAIL: "FAIL"}.get(check.status, "warn")
        ctx.log(f"  qa: {mark} {check.name}: {check.detail}")
    if not report.passed:
        failed = ", ".join(c.name for c in report.checks if c.status == FAIL)
        raise QAFailed(f"QA failed: {failed}. See qa_report.json in {ctx.project.dir}")
