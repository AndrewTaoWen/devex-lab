"""'repomap call --from TEST': call a function from inside a recorded test, with some values replaced and the test's own
objects for the rest."""
import json, subprocess, sys, textwrap

import pytest

from conftest import CLI, git, repomap

PKG = {
    "src/demo/__init__.py": "",
    "src/demo/store.py": """
        import functools

        LOG = []

        class Base:
            def label(self):
                return "base"

        class Store(Base):
            def __init__(self):
                self.items = []

            def add(self, item, note=None):
                self.items.append(item)
                return self.size()

            def size(self):
                return len(self.items)

            def label(self):
                return super().label() + "!"

            @classmethod
            def make(cls, n):
                return cls.__name__ * n

            @staticmethod
            def double(n):
                return n * 2

        def fill(store, first, *rest, last):
            for item in (first, *rest, last):
                store.add(item)
            return store.size()

        @functools.lru_cache
        def slow(n):
            if n < 0:
                raise ValueError("no")
            return n

        def numbers(n):
            yield n
        """,
    "src/demo/app.py": """
        from .store import Store, fill, slow, numbers   # aliases

        def run(store):
            slow(3)
            list(numbers(2))
            store.label()
            return fill(store, "a", last="z")
        """,
    "tests/test_demo.py": """
        import os
        import pytest
        from demo.app import run
        from demo.store import Store, slow

        @pytest.fixture(scope="module")
        def shared():
            return Store().add("shared")

        @pytest.fixture
        def store():
            s = Store()
            s.add("old")
            yield s
            open("cleaned", "w").close()

        def test_other(shared):
            assert shared == 1

        def test_run(shared, store):
            assert run(store) == 3
            assert store.add("more") == 4
            open("after", "w").close()

        def test_kinds():
            assert Store.make(1) == "Store" and Store.double(2) == 4
        """,
}
RUN, STORE = "tests/test_demo.py::test_run", "demo/store.py:"


@pytest.fixture
def demo(tmp_path):
    for rel, source in PKG.items():
        path = tmp_path / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(textwrap.dedent(source))
    git(tmp_path, "init", "-q")
    git(tmp_path, "add", "-A")
    git(tmp_path, "commit", "-qm", "init")
    repomap(tmp_path, "record", "--package", "src/demo", "--python", sys.executable)
    repomap(tmp_path, "graph", "update")
    for left in ("cleaned", "after"):
        (tmp_path / left).unlink()
    return tmp_path


def call(repo, function, *options, test=RUN):
    return json.loads(repomap(repo, "call", "--from", test, "--function", STORE + function, *options, "--json"))


def refused(repo, function, *options, test=RUN):
    result = subprocess.run([sys.executable, "-m", "repomap", "call", "--from", test, "--function", STORE + function, *options],
                            cwd=repo, capture_output=True, text=True, env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"})
    assert result.returncode == 1 and "Traceback" not in result.stderr
    assert not (repo / ".repomap/runs.json").exists()
    return result.stderr


def test_your_value_is_used_and_the_rest_is_the_tests_own(demo):
    """fill is called through an alias with the test's store, which already holds an item; only 'last' is replaced. Only
    that call and what it calls is recorded, and the run is first in the list."""
    run = call(demo, "fill", "--set", "last='y'")
    assert run["result"]["returned"]["repr"] == "3"
    assert run["name"] == f"call::demo.store:fill(last='y') in {RUN}"
    rows = json.loads(repomap(demo, "flow", "run", run["name"], "--json"))["rows"]
    assert [row["function"].split(":")[1] for row in rows] == ["fill", "Store.add", "Store.size", "Store.add", "Store.size",
                                                               "Store.size"]
    assert rows[0]["args"]["last"]["repr"] == "'y'" and rows[0]["args"]["first"]["repr"] == "'a'"
    assert rows[0]["depth"] == 1 and rows[1]["parent_seq"] == 0
    assert json.loads(repomap(demo, "flow", "tests", "--json"))[0][0] == run["name"]


def test_the_test_stops_at_the_call_and_cleans_up(demo):
    """Nothing after the call runs, the fixture's cleanup does, and the suite's recording is unchanged."""
    before = [(demo / ".repomap" / name).read_bytes() for name in ("memory.json", "calls.json", "graph.db")]
    call(demo, "fill")
    assert (demo / "cleaned").exists() and not (demo / "after").exists()
    assert before == [(demo / ".repomap" / name).read_bytes() for name in ("memory.json", "calls.json", "graph.db")]


def test_the_chosen_call_among_several(demo):
    """Calls are counted as recorded: 1 is in the fixture, 2 and 3 in fill, 4 in the test. The module fixture's own call
    ran in another test when recording, and here it runs in this one, without shifting the count in the test body."""
    run = call(demo, "Store.add", "--nth", "4", "--set", "item='mine'")
    assert run["result"]["returned"]["repr"] == "4" and run["name"].endswith("(call 4)")
    assert "has 4 recorded calls" in refused_after(demo, "Store.add", "--nth", "5")


def refused_after(repo, *args):
    (repo / ".repomap/runs.json").unlink()
    return refused(repo, *args)


def test_methods_of_every_kind_and_decorated_functions(demo):
    """Class and static methods and a function behind a decorator are called with your values; a raise is recorded."""
    kinds = "tests/test_demo.py::test_kinds"
    assert call(demo, "Store.make", "--set", "n=2", test=kinds)["result"]["returned"]["repr"] == "'StoreStore'"
    assert call(demo, "Store.double", "--set", "n=21", test=kinds)["result"]["returned"]["repr"] == "42"
    assert call(demo, "slow", "--set", "n=-1")["result"]["raised"] == "ValueError: no"


def test_what_cannot_be_called_is_explained(demo):
    """super(), generators, unknown parameters, values that fail and calls that aren't there say why and save nothing."""
    assert "super()" in refused(demo, "Store.label")
    assert "generator" in refused(demo, "numbers")
    assert "not one of its parameters (store, first, rest, last)" in refused(demo, "fill", "--set", "nope=1")
    assert "last=missing: NameError" in refused(demo, "fill", "--set", "last=missing")
    assert "not a Python expression" in refused(demo, "fill", "--set", "last=(")
    assert "NAME=EXPRESSION" in refused(demo, "fill", "--set", "last")
    assert "no recorded test" in refused(demo, "fill", test="tests/test_demo.py::test_gone")
    assert "has 0 recorded calls" in refused(demo, "fill", test="tests/test_demo.py::test_kinds")


def test_a_call_the_test_no_longer_makes(demo):
    """After an edit that removes the call, it says the test doesn't get there."""
    app = demo / "src/demo/app.py"
    app.write_text(app.read_text().replace('return fill(store, "a", last="z")', "return 3"))
    assert "no longer reaches call 1 of fill" in refused(demo, "fill")
