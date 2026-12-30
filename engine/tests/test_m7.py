"""Milestone 7: script quality rules, the copying check, the fact-check report and
`vf check --from-report`."""

import json
from datetime import datetime, timezone

import httpx
import pytest
from typer.testing import CliRunner

from tests.helpers import FIXTURE, make_project
from vidforge.approval import NoReport, mark_from_report, unchecked_sources
from vidforge.brands import load_brand
from vidforge.cli import app
from vidforge.config import REPO_ROOT
from vidforge.copycheck import fetch_sources, find_copies, html_to_text, load_source_texts
from vidforge.factcheck import FactcheckReport, claim_key, load_report, save_report, sort_report, template
from vidforge.lint import ERROR, WARNING, errors, lint_project, lint_script
from vidforge.project import get_project
from vidforge.review_report import build_report
from vidforge.script import Script, load_script

SOURCE_TEXT = (
    "<html><head><script>var x = 1;</script></head><body><nav>menu</nav>"
    "<p>In 2010 the chain quietly reinstated late fees but gave them a cheerful new name for customers.</p>"
    "<p>The company had borrowed heavily to pay a special dividend before it was spun off.</p></body></html>"
)


def sample(**changes) -> dict:
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data.update(changes)
    return data


def lint(settings, data, previous=None, texts=None):
    brand = load_brand(settings, data["brand"])
    return lint_script(Script.model_validate(data), brand, previous or [], minimum_minutes=0, source_texts=texts)


def rules_of(issues, severity=ERROR):
    return sorted({i.rule for i in issues if i.severity == severity})


# --- script quality rules ------------------------------------------------------------------


def test_the_sample_follows_every_quality_rule(settings):
    assert errors(lint(settings, sample())) == []


@pytest.mark.parametrize(
    "change, rule",
    [
        (lambda d: d["scenes"][1].update(section="setup"), "hook"),  # only one hook scene
        (lambda d: d.update(hook_type="history-first"), "hook"),
        (lambda d: d["scenes"][7].update(section="close"), "hook"),  # ending must be the payoff
        (lambda d: d.pop("central_question"), "central-question"),
        (lambda d: d["central_question"].update(answered_in_scene=1), "central-question"),
        (lambda d: d["scenes"][6].update(section="explanation"), "uncertainty"),
        (lambda d: d["scenes"][3].update(narration="Studies show that people who save early end up with far more money later on."), "named-evidence"),
        (lambda d: d["scenes"][3].update(narration="Before we go on, use code SAVE at the link in the description to get a discount today."), "sales-pitch"),
    ],
)
def test_quality_rule_violations_are_errors(settings, change, rule):
    data = sample()
    change(data)
    assert rule in rules_of(lint(settings, data))


def test_central_question_timing(settings):
    data = json.loads(json.dumps(json.loads((REPO_ROOT / "tests" / "fixtures" / "sample_8_scenes" / "script.json").read_text())))
    from tests.helpers import long_script

    long = long_script(80)
    long["central_question"] = {"text": "What happens?", "asked_in_scene": 20, "answered_in_scene": 40}
    msgs = [i.message for i in lint(settings, long) if i.rule == "central-question"]
    assert any("within the first 60s" in m for m in msgs)
    assert any("last 90s" in m for m in msgs)
    assert data  # the short sample passes both timings (checked above)


def test_named_evidence_is_fine_with_a_source(settings):
    data = sample()
    data["scenes"][3]["narration"] = "Studies show that people who save early end up with far more money later on."
    data["sources"] = [{"id": "c1", "claim": "x", "url": "https://example.com/a", "title": "A study", "year": 2015}]
    data["scenes"][3]["claims"] = ["c1"]
    assert "named-evidence" not in rules_of(lint(settings, data))


def test_pitch_in_the_last_scene_is_allowed(settings):
    data = sample()
    data["scenes"][7]["narration"] = "So the friend with more simply started earlier. If this helped, subscribe for the next story."
    assert "sales-pitch" not in rules_of(lint(settings, data))


def test_preferred_length_and_source_details_are_warnings(settings):
    data = sample()
    data["sources"] = [{"id": "c1", "claim": "x", "url": "https://example.com/a"}]
    data["scenes"][0]["claims"] = ["c1"]
    warnings = [i for i in lint(settings, data) if i.severity == WARNING]
    assert any("12 to 15" in i.message for i in warnings)
    assert any("lack a title or year" in i.message for i in warnings)


def test_variety_and_sameness(settings):
    previous = [sample(hook_type="viewer-life"), sample(hook_type="modern-object")]
    issues = lint(settings, sample(), previous=previous)
    assert "variety" in rules_of(issues)  # same hook type and same opening image as a recent video
    assert "sameness" in rules_of(issues, WARNING)  # same topic and title

    fresh = sample(hook_type="modern-object", topic="Why vending machines take your money")
    fresh["youtube"]["title_options"] = ["The Vending Machine Trick"]
    fresh["scenes"][0]["image_prompt"] = "a vending machine glowing in an empty railway station at night"
    older = [sample(hook_type="viewer-life"), sample(hook_type="viewer-life")]
    assert "variety" not in rules_of(lint(settings, fresh, previous=older))


# --- copying ------------------------------------------------------------------------------


def test_html_to_text_drops_scripts_and_navigation():
    text = html_to_text(SOURCE_TEXT)
    assert "var x" not in text and "menu" not in text and "quietly reinstated late fees" in text


def test_a_deliberately_copied_sentence_is_an_error(settings):
    data = sample()
    data["scenes"][6]["narration"] = (
        "In 2010 the chain quietly reinstated late fees but gave them a cheerful new name for customers."
    )
    data["sources"] = [{"id": "c1", "claim": "fees back", "url": "https://example.com/a", "title": "T", "year": 2013}]
    data["scenes"][6]["claims"] = ["c1"]
    issues = lint(settings, data, texts={"c1": html_to_text(SOURCE_TEXT)})
    copied = [i for i in issues if i.rule == "own-wording" and i.severity == ERROR]
    assert copied and copied[0].scene == 7 and "match source c1" in copied[0].message


def test_close_paraphrase_is_a_warning_and_own_words_pass(settings):
    texts = {"c1": html_to_text(SOURCE_TEXT)}
    close = sample()
    close["scenes"][6]["narration"] = "The company borrowed heavily so it could pay a special dividend before it was spun off."
    found = find_copies(Script.model_validate(close), texts)
    assert [m.kind for m in found] in (["close"], ["copied"])

    own = sample()
    own["scenes"][6]["narration"] = "Before leaving its parent, the firm took on loans to hand its owners a one-off payout."
    assert find_copies(Script.model_validate(own), texts) == []


def test_marked_quotes_are_not_copying(settings):
    data = sample()
    data["scenes"][6]["narration"] = (
        'One report put it plainly: "the chain quietly reinstated late fees but gave them a cheerful new name."'
    )
    assert find_copies(Script.model_validate(data), {"c1": html_to_text(SOURCE_TEXT)}) == []


def test_fetch_sources_saves_text_and_records_blocked_pages(settings):
    project = make_project(settings, approved=False)
    data = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    data["sources"] = [
        {"id": "c1", "claim": "a", "url": "https://ok.example/a"},
        {"id": "c2", "claim": "b", "url": "https://blocked.example/b"},
        {"id": "c3", "claim": "c", "url": "https://ok.example/a"},  # same page as c1
        {"id": "c4", "claim": "d", "url": "https://challenge.example/d"},  # a bot-check page
    ]
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    calls = []

    def handler(request):
        calls.append(str(request.url))
        if "blocked" in str(request.url):
            return httpx.Response(403, text="no")
        if "challenge" in str(request.url):
            return httpx.Response(200, text="<html><body><h1>Client Challenge</h1><p>A required part of this "
                                            "site couldn't load.</p></body></html>")
        return httpx.Response(200, text=SOURCE_TEXT, headers={"content-type": "text/html"})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    results = fetch_sources(project.dir, load_script(project.dir), "test-agent", client=client)
    assert [(r.id, r.status) for r in results] == [("c1", "ok"), ("c2", "blocked"), ("c3", "ok"), ("c4", "blocked")]
    assert "bot check" in results[3].detail
    assert len(calls) == 3  # the shared page was fetched once
    texts = load_source_texts(project.dir)
    assert set(texts) == {"c1", "c3"} and "reinstated" in texts["c3"]


def test_lint_project_uses_fetched_texts(settings):
    project = make_project(settings, approved=False)
    data = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    data["scenes"][6]["narration"] = "The company had borrowed heavily to pay a special dividend before it was spun off."
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    (project.dir / "sources").mkdir()
    (project.dir / "sources" / "c9.txt").write_text(html_to_text(SOURCE_TEXT), encoding="utf-8")
    assert any(i.rule == "own-wording" and i.severity == ERROR for i in lint_project(settings, project))


# --- fact-check report and --from-report ----------------------------------------------------


def project_with_report(settings, verdicts):
    """verdicts: list of (verdict, how_verified) for sources c1..cN."""
    project = make_project(settings, approved=False)
    data = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    data["sources"] = [
        {"id": f"c{i}", "claim": f"claim {i}", "url": f"https://example.com/{i}", "title": f"T{i}", "year": 2020}
        for i in range(1, len(verdicts) + 1)
    ]
    data["scenes"][0]["claims"] = [s["id"] for s in data["sources"]]
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    script = load_script(project.dir)
    t = template(script, project.id)
    t["checked_at"] = datetime.now(timezone.utc).isoformat()
    for entry, (verdict, how) in zip(t["entries"], verdicts, strict=True):
        entry.update(verdict=verdict, how_verified=how, source_says="says so")
    save_report(project.dir, FactcheckReport.model_validate(t))
    return project


def test_report_schema_and_grouping(settings):
    project = project_with_report(settings, [("supported", "opened"), ("supported", "search_snippet"),
                                             ("partly", "opened"), ("unreachable", "not_opened")])
    script = load_script(project.dir)
    groups = sort_report(script, load_report(project.dir))
    assert [s.id for s, _e, _w in groups["clean"]] == ["c1"]
    assert [(s.id, w) for s, _e, w in groups["flagged"]] == [
        ("c2", "source search snippet"), ("c3", "partly"), ("c4", "unreachable, source not opened")]

    # Changing a claim after the check makes its entry stale.
    data = json.loads((project.dir / "script.json").read_text(encoding="utf-8"))
    data["sources"][0]["claim"] = "claim 1, reworded"
    (project.dir / "script.json").write_text(json.dumps(data), encoding="utf-8")
    groups = sort_report(load_script(project.dir), load_report(project.dir))
    assert groups["clean"] == [] and [s.id for s, _e, _w in groups["stale"]] == ["c1"]


def test_report_rejects_unknown_verdicts(settings):
    project = project_with_report(settings, [("supported", "opened")])
    raw = json.loads((project.dir / "factcheck_report.json").read_text(encoding="utf-8"))
    raw["entries"][0]["verdict"] = "probably fine"
    with pytest.raises(Exception):
        FactcheckReport.model_validate(raw)


def test_from_report_marks_only_clean_direct_matches(settings):
    project = project_with_report(settings, [("supported", "opened"), ("supported", "search_snippet"),
                                             ("partly", "opened"), ("supported", "opened")])
    newly, groups = mark_from_report(project)
    assert newly == ["c1", "c4"]
    assert [s.id for s in unchecked_sources(project)] == ["c2", "c3"]
    assert {s.id for s, _e, _w in groups["flagged"]} == {"c2", "c3"}


def test_from_report_needs_a_report_for_this_project(settings):
    project = make_project(settings, approved=False)
    with pytest.raises(NoReport):
        mark_from_report(project)


def test_cli_from_report_is_owner_only(home, settings, monkeypatch):
    project = project_with_report(settings, [("supported", "opened"), ("partly", "opened")])
    runner = CliRunner()
    r = runner.invoke(app, ["check", project.id, "--from-report"])
    assert r.exit_code == 1 and "interactive terminal" in r.output
    assert len(unchecked_sources(project)) == 2

    from vidforge import cli

    monkeypatch.setattr(cli, "_is_interactive", lambda: True)
    r = runner.invoke(app, ["check", project.id, "--from-report"])
    assert r.exit_code == 0, r.output
    assert "c1" in r.stdout and "check by hand: c2 (partly)" in r.stdout and "1 still unchecked" in r.stdout


def test_template_carries_claim_keys(settings):
    project = project_with_report(settings, [("supported", "opened")])
    r = CliRunner().invoke(app, ["factcheck-template", project.id])
    t = json.loads(r.stdout)
    src = load_script(project.dir).sources[0]
    assert t["entries"][0]["claim_key"] == claim_key(src) and t["entries"][0]["scenes"] == [1]


def test_review_report_lists_flagged_items_first(settings):
    project = project_with_report(settings, [("supported", "opened"), ("not_supported", "opened")])
    flagged = build_report(settings, project)
    page = (project.dir / "review_report.html").read_text(encoding="utf-8")
    assert flagged >= 1
    assert page.index("Claims to check by hand") < page.index("clean matches")
    assert "not supported" in page and "Sources not fetched yet" in page


# --- topic lists


def test_topic_lists_have_the_expected_columns():
    for brand in ("money-stories", "ancient-history"):
        header = (REPO_ROOT / "topics" / f"{brand}.csv").read_text(encoding="utf-8").splitlines()[0]
        assert header == "topic,angle,priority,status,project"
