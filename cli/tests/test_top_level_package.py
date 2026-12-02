"""A package that sits at the top of the repo (pkg/, not src/pkg/), like pyarrow or requests: its recorded paths
start with 'pkg/', so the web page, impact on a diff and older recordings all have to treat the prefix as ''."""
import json, os, shutil, sys

import pytest

from conftest import SHOPKIT, git, repomap
from repomap import cli


@pytest.fixture(scope="module")
def flat_shop(tmp_path_factory):
    """shopkit with its package moved from src/shopkit to shopkit/ at the top of the repo, then recorded."""
    d = tmp_path_factory.mktemp("flat") / "shopkit"
    shutil.copytree(SHOPKIT / "src" / "shopkit", d / "shopkit", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(SHOPKIT / "tests", d / "tests", ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    git(d, "init", "-q")
    git(d, "add", "-A")
    git(d, "commit", "-qm", "init")
    repomap(d, "record", "--package", "shopkit", "--python", sys.executable)
    return d


def in_repo(repo, work):
    previous_dir = os.getcwd()
    os.chdir(repo)
    try:
        return work()
    finally:
        os.chdir(previous_dir)


def test_package_prefix_is_the_folder_that_holds_the_package():
    assert cli.package_prefix("src/shopkit") == "src/"
    assert cli.package_prefix("libs/core/shopkit") == "libs/core/"
    assert cli.package_prefix("shopkit") == ""


def test_a_top_level_package_is_recorded_with_an_empty_prefix(flat_shop):
    memory = json.loads((flat_shop / ".repomap" / "memory.json").read_text())
    assert memory["prefix"] == ""
    assert "shopkit/money.py" in memory["hashes"]


def test_the_web_page_shows_which_tests_run_each_function(flat_shop):
    """Before the fix the page cut two letters off every path ('rrow/fs.py' for pyarrow), so it showed no function
    as run by a test and no call edges."""
    data = in_repo(flat_shop, lambda: cli.ui_data(cli.load()))
    by_name = {name: tests for name, _start, _end, tests in data["fns"]}
    assert by_name["shopkit/money.py:round_cents"], "round_cents should be run by some test"
    assert all(name.startswith("shopkit/") for name in by_name)
    assert data["edges"], "the page should get the recorded call edges"


def test_impact_finds_an_uncommitted_edit_in_a_top_level_package(flat_shop):
    money = flat_shop / "shopkit" / "money.py"
    original = money.read_text()
    money.write_text(original.replace("halves up.", "halves up, always."))
    try:
        result = json.loads(repomap(flat_shop, "impact", "--json"))
    finally:
        money.write_text(original)
    assert "shopkit/money.py:round_cents" in result["changed"]
    assert result["tests"]


def test_an_older_recording_with_a_dot_slash_prefix_still_loads(flat_shop, tmp_path):
    """Recordings made before the fix stored './' for a top-level package; loading one fixes it in place."""
    copy = tmp_path / "shopkit"
    shutil.copytree(flat_shop, copy, symlinks=True)
    memory_file = copy / ".repomap" / "memory.json"
    memory = json.loads(memory_file.read_text())
    memory_file.write_text(json.dumps(dict(memory, prefix="./")))
    assert in_repo(copy, cli.load)["prefix"] == ""
