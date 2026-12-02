"""What a run gave back is printed with the package's own __repr__ or __str__; those calls are repomap's, not the run's."""
import json, textwrap

import pytest

from conftest import repomap

PKG = {
    "src/shapes/__init__.py": "",
    "src/shapes/core.py": """
        class BadSize(Exception):
            def __str__(self):
                return "bad size " + text(self.args[0])

        class Box:
            def __init__(self, size):
                if size < 0:
                    raise BadSize(size)
                self.size = size

            def __repr__(self):
                return "Box " + text(self.size)

        def text(value):
            return str(value)

        def make(size):
            return Box(size)

        def show(size):
            return repr(Box(size))
        """,
    "src/shapes/__main__.py": """
        import sys
        from .core import make
        make(int(sys.argv[1]))
        """,
    "tests/test_core.py": """
        from shapes.core import make

        def test_make():
            make(1)
        """,
    "pyproject.toml": """
        [tool.pytest.ini_options]
        pythonpath = ["src"]
        """,
}


@pytest.fixture
def shapes(tmp_path):
    for name, text in PKG.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(textwrap.dedent(text).lstrip())
    return tmp_path


def rows(repo, run):
    recorded = json.loads(repomap(repo, "flow", "run", run["name"], "--json"))["rows"]
    return [row["function"].split(":")[1] for row in recorded if "<module>" not in row["function"]]


def call(repo, *args):
    return json.loads(repomap(repo, *args, "--json"))


def test_a_call_ends_with_its_own_last_call(shapes):
    run = call(shapes, "call", "shapes.core:make(2)")
    assert run["result"]["returned"]["repr"] == "Box 2"
    assert rows(shapes, run) == ["make", "Box.__init__"] and run["steps"] == 2


def test_a_call_that_raises_ends_with_its_own_last_call(shapes):
    run = call(shapes, "call", "shapes.core:make(-1)")
    assert run["result"]["raised"] == "BadSize: bad size -1"
    assert rows(shapes, run) == ["make", "Box.__init__"]


def test_a_repr_the_call_makes_itself_is_still_recorded(shapes):
    run = call(shapes, "call", "shapes.core:show(2)")
    assert rows(shapes, run) == ["show", "Box.__init__", "Box.__repr__", "text"]


def test_a_call_from_a_test_ends_with_its_own_last_call(shapes):
    repomap(shapes, "record")
    at = ["call", "--from", "tests/test_core.py::test_make", "--function", "shapes/core.py:make"]
    run = call(shapes, *at, "--set", "size=2")
    assert run["result"]["returned"]["repr"] == "Box 2" and rows(shapes, run) == ["make", "Box.__init__"]
    run = call(shapes, *at, "--set", "size=-1")
    assert run["result"]["raised"] == "BadSize: bad size -1" and rows(shapes, run) == ["make", "Box.__init__"]


def test_a_command_that_raises_ends_with_its_own_last_call(shapes):
    run = json.loads(repomap(shapes, "trace", "--json", "--", "python", "-m", "shapes", "-1"))
    assert run["result"]["raised"] == "BadSize: bad size -1"
    assert rows(shapes, run)[-2:] == ["make", "Box.__init__"]  # after the calls of importing it
