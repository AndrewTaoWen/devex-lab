"""Code from outside the recorded package stays out of the recording, even when it looks exactly like the package's
own code: two empty __init__.py files compile to code objects that compare equal."""
import json, subprocess, sys

from conftest import git, repomap


def test_an_empty_init_in_another_package_is_not_recorded(tmp_path):
    repo = tmp_path / "repo"
    (repo / "mypkg").mkdir(parents=True)
    (repo / "mypkg" / "__init__.py").write_text("")
    (repo / "mypkg" / "core.py").write_text("def double(x):\n    return 2 * x\n")
    (repo / "otherlib").mkdir()  # outside the package, like a library in site-packages
    (repo / "otherlib" / "__init__.py").write_text("")
    (repo / "tests").mkdir()
    (repo / "tests" / "test_core.py").write_text(
        "import mypkg\n"
        "from mypkg.core import double\n\n\n"
        "def test_double_then_import_another_package():\n"
        "    assert double(2) == 4\n"
        "    import otherlib  # its empty __init__.py runs after the package's own has been seen\n")
    git(repo, "init", "-q")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "init")
    repomap(repo, "record", "--package", "mypkg", "--python", sys.executable)
    memory = json.loads((repo / ".repomap" / "memory.json").read_text())
    recorded_files = {key.split(":", 1)[0] for key in memory["functions"]}
    assert "mypkg/core.py" in recorded_files
    assert not any(path.startswith("otherlib") for path in recorded_files), recorded_files
    assert all(path.startswith("mypkg/") for path in recorded_files), recorded_files
