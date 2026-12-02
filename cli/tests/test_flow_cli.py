"""'repomap flow': the Flow view's data as JSON, for editors such as the VS Code extension."""
import json, subprocess, sys, time

from conftest import CLI, repomap

ADD_TASK = "tests/test_app.py::test_add_task_shows_on_the_list"


def flow_json(repo, *args):
    return json.loads(repomap(repo, "flow", *args, "--json"))


def test_tests_lists_every_recorded_test_with_its_call_count(taskboard):
    """Each recorded test comes with how many calls it made and whether recording stopped at the cap."""
    tests = {name: (count, cut) for name, count, cut in flow_json(taskboard, "tests")}
    assert len(tests) == 14
    assert tests[ADD_TASK][0] > 20 and tests[ADD_TASK][1] is False


def test_run_gives_one_tests_calls_in_order_with_their_values(taskboard):
    """The add-task test's calls come in order with the values that went in and came back, and where its body
    starts, so setup calls (create_app) can be told apart."""
    run = flow_json(taskboard, "run", ADD_TASK)
    names = [row["function"].split(":", 1)[1] for row in run["rows"]]
    assert names.index("create_app") < run["call_seq"] <= names.index("create")
    form_call = run["rows"][names.index("read_task_form")]
    assert "'title': '  Buy   milk '" in form_call["args"]["form"]["repr"]
    assert form_call["ret"]["repr"].startswith("('Buy milk'")


def test_functions_says_where_each_function_is_and_which_tests_call_it(taskboard):
    """Each function a recorded test calls has its file path from the repo root and its lines, so an editor can put
    a lens above it, and its tests with the shortest first, so 'show flow' opens the easiest one to follow."""
    functions = {f["key"].split(":", 1)[1]: f for f in flow_json(taskboard, "functions")}
    create_task = functions["create_task"]
    assert create_task["path"] == "src/taskboard/views.py" and create_task["start"] == 11 and create_task["end"] == 17
    assert ADD_TASK in create_task["tests"]
    counts = dict((name, count) for name, count, _ in flow_json(taskboard, "tests"))
    assert [counts[t] for t in create_task["tests"]] == sorted(counts[t] for t in create_task["tests"])
    assert not any("<locals>" in key for key in functions)


def test_run_without_a_test_says_what_to_pass(taskboard):
    """Asking for a run without naming a test explains what is missing instead of failing with a traceback."""
    result = subprocess.run([sys.executable, "-m", "repomap", "flow", "run"], cwd=taskboard, capture_output=True,
                            text=True, env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"})
    assert result.returncode != 0 and "needs a test" in result.stderr


def test_answers_fast_enough_to_run_on_demand(taskboard):
    """Editors run these on demand instead of keeping a server, so each answer takes well under two seconds on the
    example app (including Python start-up)."""
    started = time.monotonic()
    flow_json(taskboard, "functions")
    assert time.monotonic() - started < 2
