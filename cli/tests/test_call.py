"""'repomap call': trace one function call with values you choose, and follow it in the Flow view like a test."""
import json, shutil, sqlite3, subprocess, sys

from conftest import CLI, TASKBOARD, repomap

PARSE_DUE = "taskboard.forms:parse_due('next week', date(2026, 11, 25))"
READ_FORM = "taskboard/forms.py:read_task_form({'title': '  Buy   milk ', 'due': 'tomorrow'}, date(2026, 11, 25))"


def flow_json(repo, *args):
    return json.loads(repomap(repo, "flow", *args, "--json"))


def test_a_call_that_raises_is_recorded_with_its_values(taskboard, tmp_path):
    """Calling parse_due with text it can't read says what was raised, and the run lists the call with the value
    that went in and the exception that came out."""
    repo = tmp_path / "taskboard"
    shutil.copytree(taskboard, repo, symlinks=True)
    out = repomap(repo, "call", PARSE_DUE)
    assert "raised FormError: 'next week' is not a date" in out
    name, steps, cut = flow_json(repo, "tests")[0]  # your own runs come first
    assert name == "call::" + PARSE_DUE and steps == 1 and cut is False
    row = flow_json(repo, "run", name)["rows"][0]
    assert row["function"] == "taskboard/forms.py:parse_due"
    assert row["args"]["text"]["repr"] == "'next week'" and row["raised"] == "FormError"


def test_a_run_never_counts_as_a_test(taskboard, tmp_path):
    """A run shows in the Flow view's list but not in the code graph: functions' tests, impact and metrics only see
    the suite, and updating the graph keeps the run."""
    repo = tmp_path / "taskboard"
    shutil.copytree(taskboard, repo, symlinks=True)
    run = json.loads(repomap(repo, "call", READ_FORM, "--json"))
    assert run["result"]["returned"]["repr"] == "('Buy milk', datetime.date(2026, 11, 26), 'normal')"
    assert [row["function"].split(":")[1] for row in flow_json(repo, "run", run["name"])["rows"]] == \
        ["read_task_form", "clean_title", "parse_due", "parse_priority"]
    functions = {f["key"]: f["tests"] for f in flow_json(repo, "functions")}
    assert not any(t.startswith("call::") for tests in functions.values() for t in tests)
    repomap(repo, "graph", "update")
    db = sqlite3.connect(repo / ".repomap" / "graph.db")
    assert db.execute("SELECT COUNT(*) FROM test_runs WHERE test LIKE 'call::%'").fetchone()[0] == 0
    assert flow_json(repo, "tests")[0][0] == run["name"]


def test_works_before_recording_and_without_tests(tmp_path):
    """In a repo nothing has been recorded in (here, the example without its tests), a call still runs and the
    Flow view's list holds it."""
    repo = tmp_path / "taskboard"
    shutil.copytree(TASKBOARD / "src", repo / "src", ignore=shutil.ignore_patterns("__pycache__"))
    repomap(repo, "call", READ_FORM)
    assert [name for name, _, _ in flow_json(repo, "tests")] == ["call::" + READ_FORM.replace("/forms.py", ".forms")]


def test_bad_input_is_explained_and_saves_nothing(tmp_path):
    """A missing ':', an expression that doesn't parse or a module that doesn't import gives a message, not a
    traceback, and no run is saved."""
    repo = tmp_path / "taskboard"
    shutil.copytree(TASKBOARD / "src", repo / "src", ignore=shutil.ignore_patterns("__pycache__"))
    for spec, message in [("parse_due('x')", "needs MODULE:EXPRESSION"), ("taskboard.forms:parse_due(",
                          "is not a Python expression"), ("taskboard.nothere:f()", "could not import taskboard.nothere")]:
        result = subprocess.run([sys.executable, "-m", "repomap", "call", spec], cwd=repo, capture_output=True,
                                text=True, env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"})
        assert result.returncode != 0 and message in result.stderr, (spec, result.stderr)
    assert not (repo / ".repomap" / "runs.json").exists()
