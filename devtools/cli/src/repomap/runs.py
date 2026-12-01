"""Runs you start yourself: one function call with values you choose ('repomap call'), recorded the same way a test is,
so the Flow view can follow it.

  repomap call "taskboard.forms:parse_due('next week', date(2026, 11, 25))"

The part before ':' is the module (or its file, 'taskboard/forms.py'); after it, any Python expression, evaluated with
that module's names in scope, plus its top package (so 'taskboard.store.TaskStore()' works from any module) and date,
datetime and timedelta. repomap writes a one-line test that evaluates it, traces that test with the pytest plugin, and
saves the calls in .repomap/runs.json under 'call::MODULE:EXPR'. Runs are kept apart from the test suite: they never
count as tests for impact, test picking, lenses or metrics, and recording or updating the graph leaves them alone.
Calling the same expression again replaces its run.

Like calls.json, runs.json holds the values that went in and came back. It is local data, don't commit it.
"""
import json, os, re, sys, tempfile, time
from pathlib import Path

RUNS = Path(".repomap/runs.json")
PREFIX = "call::"

# the module is imported while pytest collects the file, so its import-time code stays out of the recorded calls
TEST_FILE = '''import datetime as _datetime, importlib as _importlib, json as _json, reprlib as _reprlib

_module = _importlib.import_module({module!r})
_package = _importlib.import_module({package!r})

def test_run():
    names = {{{package!r}: _package, **vars(_module)}}
    names.update(date=_datetime.date, datetime=_datetime.datetime, timedelta=_datetime.timedelta)
    short = _reprlib.Repr(maxstring=300, maxother=300, maxlist=20, maxdict=20, maxtuple=20, maxset=20).repr
    try:
        value = eval(compile({expr!r}, "<repomap call>", "eval"), names)
        result = {{"returned": {{"type": type(value).__name__, "repr": short(value)}}}}
    except Exception as error:
        result = {{"raised": f"{{type(error).__name__}}: {{error}}"[:300]}}
    with open({result_path!r}, "w") as out:
        _json.dump(result, out)
'''


def parse(spec, package=None):
    """'module:expr' -> (module, expr). The module can be dotted ('taskboard.forms') or a file
    ('taskboard/forms.py', or 'src/taskboard/forms.py' from the repo root)."""
    module, sep, expr = spec.partition(":")
    module, expr = module.strip(), expr.strip()
    if not sep or not module or not expr:
        sys.exit("repomap call needs MODULE:EXPRESSION, e.g. \"taskboard.forms:parse_due('next week', "
                 "date(2026, 11, 25))\"")
    if module.endswith(".py"):
        base = str(Path(package).parent) + "/" if package else ""
        if base not in ("./", "") and module.startswith(base):
            module = module[len(base):]
        module = re.sub(r"(/__init__)?\.py$", "", module).replace("/", ".")
    try:
        compile(expr, "<repomap call>", "eval")
    except SyntaxError as error:
        sys.exit(f"repomap call: {expr!r} is not a Python expression ({error.msg})")
    return module, expr


def load():
    try:
        return json.loads(RUNS.read_text())
    except (OSError, ValueError):
        return {}


def save(runs):
    RUNS.parent.mkdir(exist_ok=True)
    RUNS.write_text(json.dumps(runs, separators=(",", ":")))


def call(spec, memory, trace):
    """Trace one call and save it as a run. memory gives the package, interpreter and trace options; trace is
    repomap.cli.trace. Returns the saved run with its name, the expression's result and how many calls it made."""
    module, expr = parse(spec, memory["package"])
    name = f"{PREFIX}{module}:{expr}"
    with tempfile.TemporaryDirectory() as folder:
        result_path = os.path.join(folder, "result.json")
        test_file = Path(folder) / "test_repomap_call.py"
        test_file.write_text(TEST_FILE.format(module=module, package=module.split(".")[0], expr=expr,
                                                result_path=result_path))
        raw = trace(memory, [str(test_file)], Path(folder) / "map.json")
        try:
            result = json.loads(Path(result_path).read_text())
        except (OSError, ValueError):  # the test file never ran: the module failed to import
            sys.exit(f"repomap call: could not import {module} with {memory['python']}. Check the name, or pass "
                     f"--package if the code lives somewhere repomap didn't guess.")
    recorded = next(iter(raw.get("calls", {}).values()), None) or {"steps": 0, "truncated": False, "rows": []}
    run = dict(recorded, spec=spec, module=module, expr=expr, result=result, made=time.time())
    runs = load()
    runs[name] = run
    save(runs)
    return dict(run, name=name)


def replay(name):
    """A saved run in the shape the Flow view takes for a test, or None if there is no such run."""
    run = load().get(name)
    if run is None:
        return None
    rows = [dict(seq=seq, depth=depth, parent_seq=parent, function=function, args=args, ret=ret, raised=raised)
            for seq, depth, parent, function, args, ret, raised in run["rows"]]
    return dict(test=name, steps=run["steps"], truncated=bool(run["truncated"]), rows=rows,
                call_seq=run.get("call_seq"), teardown_seq=run.get("teardown_seq"), result=run.get("result"))


def listing():
    """[[name, steps, truncated]] for every saved run, newest first."""
    runs = sorted(load().items(), key=lambda item: -item[1].get("made", 0))
    return [[name, run["steps"], bool(run["truncated"])] for name, run in runs]
