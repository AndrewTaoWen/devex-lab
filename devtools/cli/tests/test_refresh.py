"""'repomap refresh' and 'repomap graph update' when the code can't run: they say why, fail, and leave the recording as
it was, so refreshing after every save is safe while code is half written."""
import json, subprocess, sys

import pytest

from conftest import CLI, repomap

TAX = "src/shopkit/tax.py"


def attempt(cwd, *a):
    return subprocess.run([sys.executable, "-m", "repomap", *a], cwd=cwd, capture_output=True, text=True,
                          env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"})


def recording(d):
    return (d / ".repomap/memory.json").read_text(), (d / ".repomap/calls.json").read_text(), \
        repomap(d, "flow", "functions", "--json")


def append(path, text):
    path.write_text(path.read_text() + text)


def refused(d, *command):
    before = recording(d)
    result = attempt(d, *command)
    assert result.returncode == 1 and "Not refreshed" in result.stderr, result.stdout + result.stderr
    assert recording(d) == before
    return result.stderr


@pytest.fixture
def built(shop):
    repomap(shop, "graph", "update")
    return shop


@pytest.mark.parametrize("command", [["refresh"], ["graph", "update"], ["graph", "update", "--no-full"]])
def test_a_syntax_error_changes_nothing(built, command):
    """Half-typed code is refused with the file and line, and what was recorded stays."""
    append(built / TAX, "\n\ndef broken(:\n")
    assert f"{TAX}:" in refused(built, *command)


@pytest.mark.parametrize("command", [["refresh"], ["graph", "update"], ["graph", "update", "--no-full"]])
def test_a_failed_import_changes_nothing(built, command):
    """Valid Python that fails when imported is refused too, with the error."""
    append(built / TAX, "\nimport no_such_module\n")
    assert "no_such_module" in refused(built, *command)


def test_a_broken_test_file_changes_nothing(built):
    """A test file that can't be imported is refused: its tests could not run."""
    append(built / "tests/test_money.py", "\nimport no_such_module\n")
    assert "no_such_module" in refused(built, "refresh")


def test_fixing_the_code_refreshes_again(built):
    """Once the code is fixed the next refresh picks it up."""
    good = (built / TAX).read_text()
    (built / TAX).write_text(good + "\ndef broken(:\n")
    refused(built, "refresh")
    (built / TAX).write_text("# moved down a line\n" + good)
    assert "Re-traced" in repomap(built, "refresh")


def test_failing_tests_are_still_recorded(built):
    """Tests that fail did run: what they did is recorded and the command succeeds."""
    append(built / "tests/test_money.py", "\n\ndef test_fails():\n    assert False\n")
    repomap(built, "refresh")
    tests = json.loads((built / ".repomap/memory.json").read_text())["tests_map"]
    assert tests["tests/test_money.py::test_fails"]["outcome"] == "fail"


def test_deleted_tests_leave_the_recording(built):
    """Deleting a test, or a whole test file, along with a change to code they ran is not an error."""
    money = built / "tests/test_money.py"
    text = money.read_text()
    first = text.index("def test_")
    (built / "src/shopkit/money.py").write_text("# moved\n" + (built / "src/shopkit/money.py").read_text())
    name = text[first + 4:text.index("(", first)]
    money.write_text(text.replace(f"def {name}(", f"def renamed_{name}("))
    repomap(built, "refresh")
    tests = json.loads((built / ".repomap/memory.json").read_text())["tests_map"]
    assert f"tests/test_money.py::{name}" not in tests
    money.unlink()
    repomap(built, "refresh")
    tests = json.loads((built / ".repomap/memory.json").read_text())["tests_map"]
    assert tests and not any(t.startswith("tests/test_money.py") for t in tests)
