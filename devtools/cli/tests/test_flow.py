"""The Flow view: one test's calls as boxes and arrows, stepping through them with the values on each arrow."""
import json, subprocess, sys
from pathlib import Path

import pytest

from conftest import CLI, repomap
from test_serve_graph import free_port, page_check, server  # noqa: F401  (server is a fixture)

RECEIPT = "tests/test_checkout.py::test_receipt"
ADD_TASK = "tests/test_app.py::test_add_task_shows_on_the_list"


@pytest.fixture
def task_server(taskboard):
    port = free_port()
    proc = subprocess.Popen([sys.executable, "-m", "repomap", "serve", "--port", str(port)], cwd=taskboard,
                            env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"}, stdout=subprocess.PIPE, text=True)
    yield proc.stdout.readline().split(": ", 1)[1].split()[0]
    proc.terminate()
    proc.wait()


def test_page_opens_on_flow_and_follows_receipt(server):
    """A fresh page opens on the Flow view, full width. test_receipt first builds a catalog and a cart, then calls
    receipt, which calls total: the 8th call. There the current box is total and its arrow shows what went in and
    what came back. The genexpr inside Cart.subtotal gets no call of its own, so all 17 recorded calls are listed."""
    report = page_check(server, "flow", RECEIPT, "7")
    assert report["opened"] == "flow" and report["sideHidden"]
    assert report["boxes"][0] == RECEIPT and "shopkit/checkout.py:receipt" in report["boxes"]
    assert report["current"] == ["shopkit/checkout.py:total"]
    arg, ret = report["onArrow"]
    assert arg.startswith("→ ") and "region=" in arg and ret.startswith("← ")
    assert report["counter"].startswith("call 8 of 17") and report["calls"] == 17
    assert report["step"].startswith("receipt → total") and "region" in report["step"]


def test_add_task_flow_shows_the_form_reaching_the_parser(task_server):
    """In the Flask app, following 'add a task' to its 6th call lands on read_task_form, called by the view with
    the form as the user typed it. Import-time module code is left out of the boxes."""
    report = page_check(task_server, "flow", ADD_TASK, "5")
    assert report["current"] == ["taskboard/forms.py:read_task_form"]
    assert report["step"].startswith("create_task → read_task_form") and "'priority': 'high'" in report["step"]
    assert not any("<module" in box for box in report["boxes"])
    assert report["arrows"] >= len(report["boxes"]) - 1


def test_right_click_offers_the_code(task_server):
    """Right-clicking a box or a line offers to open its code, here or to the side, and asks for the right function.
    Escape closes the menu and Shift+F10 opens it from the keyboard."""
    report = page_check(task_server, "flowmenu", ADD_TASK)
    assert report["options"] == ["Go to code", "Open code to the side", "Preview code", "Run with values…"]
    assert report["escaped"] and report["closed"]
    first = report["box"]
    assert report["asked"] == [[first, False], [first, True], [first, True], ["test", False]]


def test_right_click_offers_to_run_a_call_with_values(task_server, taskboard):
    """"Run with values…" names the function and the row of its call: a line's own call, a box's first one. The test's
    box has no values to give, so it isn't offered there."""
    report = page_check(task_server, "flowmenu", ADD_TASK)
    assert report["testOptions"] == ["Go to code", "Open code to the side", "Preview code"]
    out = subprocess.run([sys.executable, "-m", "repomap", "flow", "run", ADD_TASK, "--json"], cwd=taskboard, text=True,
                         env={"PYTHONPATH": str(CLI / "src"), "PATH": "/usr/bin:/bin"}, stdout=subprocess.PIPE, check=True).stdout
    rows = [row["function"] for row in json.loads(out)["rows"]]
    (box, first), (line, row) = report["ran"]
    assert box == report["box"] and rows.index(box) == first
    assert rows[row] == line and row > first


def test_preview_shows_the_code(task_server):
    """Preview code shows the function's file, line numbers and code, coloured as Python: a '#' inside a string is not a
    comment, and '<' is shown as it is. Escape or a click elsewhere closes it; code that can't be found says so."""
    report = page_check(task_server, "flowmenu", ADD_TASK)
    preview = report["preview"]
    assert preview["head"] == "src/app.py:9" and preview["numbers"] == "9\n10\n11"
    assert preview["code"] == 'def f(x):\n    """a <b> doc"""\n    return "#no", 12  # yes'
    assert preview["parts"] == [["ck", "def"], ["cf", "f"], ["cs", '"""a <b> doc"""'], ["ck", "return"], ["cs", '"#no"'],
                                ["cn", "12"], ["cc", "# yes"]]
    assert report["previewEscaped"] and report["previewAway"]
    assert report["previewError"] == "Couldn't find its code."


def test_the_page_has_no_code_menu_without_an_editor(task_server):
    """The browser page has no editor to open code in, so its Flow view has no options to show."""
    report = page_check(task_server, "flow", ADD_TASK, "5")
    assert report["current"] == ["taskboard/forms.py:read_task_form"] and report["codeMenu"] == 0


def test_the_step_controls_can_have_a_strip_of_their_own(task_server):
    """With a strip, only the Test box stays in the bar, and stepping leaves it alone. The strip steps, plays, says which
    test is shown and finds functions."""
    report = page_check(task_server, "flowstrip", ADD_TASK)
    assert report["bar"] == ["fltest"] and sorted(report["strip"]) == ["flback", "flfind", "flnext", "flplay"]
    assert report["shown"] == "Showing test_add_task_shows_on_the_li…"
    assert report["first"].startswith("call 1 of") and report["moved"].startswith("call 2 of") and report["sameBox"]
    assert report["playing"] == "Pause" and report["found"] == ["taskboard/forms.py:read_task_form"]


def test_the_test_list_opens_under_its_box(task_server):
    """Clicking the Test box lists every recorded test right under it, whatever the box holds. Typing narrows the list
    to names with every word typed; Escape puts the box back; Enter or a click picks."""
    report = page_check(task_server, "flowlist", "bad date")
    assert len(report["all"]) == 14 and report["before"] in report["all"]
    assert report["under"] == [0, 2]
    bad_date = "tests/test_app.py::test_bad_date_is_refused"
    assert report["matching"] == [bad_date] and report["before"] != bad_date
    assert report["escaped"] == [report["before"], True]
    assert report["picked"] == [bad_date, True]
    assert report["clicked"] == [report["before"], True]


def test_find_a_function_and_see_whole_values(task_server):
    """Finding TaskStore.in_order in the test that orders the list lands on its first call. The panel lists every
    task that went in and came back, one per line and uncut, so the order can be compared; the ▸ on its line opens
    the same values in the list."""
    report = page_check(task_server, "flowfind", "tests/test_app.py::test_list_puts_open_and_urgent_first", "TaskStore.in_order")
    assert report["current"] == ["taskboard/store.py:TaskStore.in_order"]
    assert report["expanded"] == "true" and "WENT IN" in report["opened"].upper()
    assert all(not item.endswith("…") for items in report["panelItems"] for item in items)


def test_find_a_function_the_test_does_not_call(task_server):
    """Asking for a function the current test never calls switches to the shortest recorded test that calls it,
    and says so."""
    report = page_check(task_server, "flowfind", "tests/test_app.py::test_add_task_shows_on_the_list", "TaskStore.mark_done")
    assert report["current"] == ["taskboard/store.py:TaskStore.mark_done"]
    assert report["test"] != "tests/test_app.py::test_add_task_shows_on_the_list"
    assert "isn't called in" in report["note"]


def test_main_path_is_bold(task_server):
    """The main path is the calls that hand work from one file to another: the route Flask calls, the view, then the
    form reader, the store and the page renderer. Helpers called inside the same file (tidying the title, escaping
    HTML) are drawn light, so the path from form to page stands out."""
    report = page_check(task_server, "flow", ADD_TASK, "0")
    main = {key.split(":")[1] for key in report["main"]}
    assert {"create", "create_task", "read_task_form", "TaskStore.add", "TaskStore.in_order", "render_page"} <= main
    assert not main & {"store_and_today", "clean_title", "parse_due", "parse_priority", "render_task", "due_label", "escape"}
    assert report["mainArrows"] >= 6


def test_setup_calls_get_their_own_colour(task_server):
    """The app the fixture builds before the test body (create_app, the empty store) is setup: it gets its own
    colour and is left off the main path, so the bold path starts where the test itself sends the request."""
    report = page_check(task_server, "flow", ADD_TASK, "0")
    setup = {key.split(":")[1] for key in report["setup"]}
    main = {key.split(":")[1] for key in report["main"]}
    assert {"create_app", "TaskStore.__init__"} <= setup
    assert not setup & main
    assert "create" in main and "create" not in setup
    assert report["setupRows"] >= 2


def test_flow_looks_like_the_editor(task_server):
    """The Flow view uses VS Code's look: square boxes, and the current call outlined in the debugger's yellow
    (the --cur colour) rather than the old orange."""
    report = page_check(task_server, "flow", ADD_TASK, "4")
    assert report["corners"] == ["0"]
    assert report["curStroke"] == report["curColour"]


def test_page_uses_editor_fonts_and_both_themes():
    """The page loads no web fonts (it uses the editor's own font stacks) and defines the yellow current-call colour
    for the light and the dark theme."""
    page = (Path(__file__).parent.parent / "src" / "repomap" / "ui.html").read_text()
    assert "fonts.googleapis.com" not in page
    assert "Menlo" in page and "Segoe UI" in page
    assert page.count("--cur:") == 3  # light, dark by system setting, dark by choice


def test_exported_page_has_the_flow_view_built_in(taskboard, tmp_path):
    """An exported page carries the shared Flow script and styles inside it (nothing is fetched from /static), so
    the Flow view still steps through a test when the file is opened on its own."""
    page = tmp_path / "taskboard.html"
    repomap(taskboard, "serve", "--export", str(page))
    text = page.read_text()
    assert "/static/" not in text and "RepomapFlow" in text and ".fln.cur rect" in text
    report = page_check(page.as_uri(), "flow", ADD_TASK, "5")
    assert report["current"] == ["taskboard/forms.py:read_task_form"]


def test_flow_script_and_styles_are_served(task_server):
    """The page loads the Flow view from /static/flow.js and /static/flow.css, the same files the VS Code panel
    uses."""
    from urllib.request import urlopen
    with urlopen(task_server.rstrip("/") + "/static/flow.js") as response:
        assert "window.RepomapFlow" in response.read().decode()
        assert response.headers["Content-Type"].startswith("text/javascript")
    with urlopen(task_server.rstrip("/") + "/static/flow.css") as response:
        assert ".fln" in response.read().decode() and response.headers["Content-Type"].startswith("text/css")
