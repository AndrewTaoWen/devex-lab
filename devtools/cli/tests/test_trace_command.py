"""'repomap trace -- CMD': trace a whole Python command or script and follow it in the Flow view like a test."""
import json, shutil, subprocess, sys

from conftest import CLI, TASKBOARD, repomap

PLAN_WEEK = '''"""Add tasks given as title/due pairs and print the list."""
import sys
from datetime import date

from taskboard.forms import FormError, read_task_form
from taskboard.store import TaskStore

store = TaskStore()
for title, due in zip(sys.argv[1::2], sys.argv[2::2]):
    try:
        clean, when, priority = read_task_form({"title": title, "due": due}, date(2026, 11, 30))
    except FormError as error:
        print("skipped:", error)
        continue
    store.add(clean, when, priority)
for task in store.in_order(store.tasks):
    print(task.title, task.due)
if not store.tasks:
    sys.exit("nothing planned")
'''


def make_repo(tmp_path):
    """The example's code and a script that uses it, nothing recorded."""
    repo = tmp_path / "taskboard"
    shutil.copytree(TASKBOARD / "src", repo / "src", ignore=shutil.ignore_patterns("__pycache__"))
    (repo / "scripts").mkdir()
    (repo / "scripts" / "plan_week.py").write_text(PLAN_WEEK)
    return repo


def flow_json(repo, *args):
    return json.loads(repomap(repo, "flow", *args, "--json"))


def test_a_script_is_traced_with_its_arguments_and_output(tmp_path):
    """The script sees its own arguments; the run keeps its output and exit code, and its calls in order with the
    values, including the date it refused."""
    repo = make_repo(tmp_path)
    run = json.loads(repomap(repo, "trace", "--json", "--", "python", "scripts/plan_week.py", "Buy milk", "tomorrow",
                             "Call mum", "next week"))
    assert run["name"] == "run::python scripts/plan_week.py 'Buy milk' tomorrow 'Call mum' 'next week'"
    assert run["result"]["exit"] == 0
    assert "skipped: 'next week' is not a date" in run["result"]["output"] and "Buy milk 2026-12-01" in run["result"]["output"]
    assert flow_json(repo, "tests")[0][0] == run["name"]
    rows = flow_json(repo, "run", run["name"])["rows"]
    refused = [r for r in rows if r["function"] == "taskboard/forms.py:parse_due" and r["raised"]]
    assert refused and refused[0]["args"]["text"]["repr"] == "'next week'"
    assert any(r["function"] == "taskboard/store.py:TaskStore.add" for r in rows)


def test_exit_codes_and_modules(tmp_path):
    """A script that stops with sys.exit('message') records exit code 1 and the message; 'python -m' runs a module."""
    repo = make_repo(tmp_path)
    stopped = json.loads(repomap(repo, "trace", "--json", "--", "scripts/plan_week.py"))
    assert stopped["result"]["exit"] == 1 and "nothing planned" in stopped["result"]["output"]
    module = json.loads(repomap(repo, "trace", "--json", "--", "python", "-m", "taskboard.render"))
    assert module["name"] == "run::python -m taskboard.render" and module["result"]["exit"] == 0


def test_only_python_commands_can_be_traced(tmp_path):
    """A program that isn't Python, or no command at all, is explained instead of failing with a traceback."""
    repo = make_repo(tmp_path)
    for args, message in [(["--", "ls"], "Only Python runs can be traced"), (["--"], "needs a command"),
                          (["--", "python", "nothere.py"], "no such script")]:
        result = subprocess.run([sys.executable, "-m", "repomap", "trace", *args], cwd=repo, capture_output=True,
                                text=True, env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"})
        assert result.returncode != 0 and message in result.stderr, (args, result.stderr)
    assert not (repo / ".repomap" / "runs.json").exists()


def test_steps_caps_a_long_run(tmp_path):
    """--steps keeps the first N calls and says the run was cut."""
    repo = make_repo(tmp_path)
    run = json.loads(repomap(repo, "trace", "--steps", "5", "--json", "--", "python", "scripts/plan_week.py",
                             "Buy milk", "tomorrow"))
    assert run["truncated"] is True and len(flow_json(repo, "run", run["name"])["rows"]) == 5
