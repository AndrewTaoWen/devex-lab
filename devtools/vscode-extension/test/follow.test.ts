import * as assert from "assert";
import * as path from "path";
import type { RecordedFunction } from "../src/cli";
import { definitionLine, functionAt, relativePath, testLocation } from "../src/follow";

// the taskboard example, as 'repomap flow functions --json' describes part of it
const FUNCTIONS: RecordedFunction[] = [
  { key: "taskboard/views.py:show_list", path: "src/taskboard/views.py", start: 6, end: 8, tests: ["tests/test_app.py::test_search"] },
  { key: "taskboard/views.py:create_task", path: "src/taskboard/views.py", start: 11, end: 17, tests: ["tests/test_app.py::test_bad_date_is_refused", "tests/test_app.py::test_add_task_shows_on_the_list"] },
  { key: "taskboard/store.py:TaskStore.in_order", path: "src/taskboard/store.py", start: 41, end: 43, tests: ["tests/test_app.py::test_list_puts_open_and_urgent_first"] },
  { key: "taskboard/store.py:TaskStore.helper", path: "src/taskboard/store.py", start: 42, end: 42, tests: ["tests/test_app.py::test_list_puts_open_and_urgent_first"] },
];

describe("functionAt", () => {
  it("finds the function whose lines hold the cursor", () => {
    assert.strictEqual(functionAt(FUNCTIONS, "src/taskboard/views.py", 13)?.key, "taskboard/views.py:create_task");
  });
  it("counts the first and last line of a function as inside it", () => {
    assert.strictEqual(functionAt(FUNCTIONS, "src/taskboard/views.py", 11)?.key, "taskboard/views.py:create_task");
    assert.strictEqual(functionAt(FUNCTIONS, "src/taskboard/views.py", 17)?.key, "taskboard/views.py:create_task");
  });
  it("finds nothing between functions or in another file", () => {
    assert.strictEqual(functionAt(FUNCTIONS, "src/taskboard/views.py", 9), undefined);
    assert.strictEqual(functionAt(FUNCTIONS, "src/taskboard/forms.py", 13), undefined);
  });
  it("prefers the innermost function when ranges nest", () => {
    assert.strictEqual(functionAt(FUNCTIONS, "src/taskboard/store.py", 42)?.key, "taskboard/store.py:TaskStore.helper");
  });
});

describe("relativePath", () => {
  it("gives a file's path inside the recording's folder with '/' separators", () => {
    const root = path.join(path.sep, "work", "taskboard");
    assert.strictEqual(relativePath(root, path.join(root, "src", "taskboard", "views.py")), "src/taskboard/views.py");
  });
  it("gives nothing for a file outside the folder", () => {
    const root = path.join(path.sep, "work", "taskboard");
    assert.strictEqual(relativePath(root, path.join(path.sep, "work", "other", "x.py")), undefined);
  });
});

describe("testLocation and definitionLine", () => {
  it("splits a test id into its file and the function to look for, without parameters or class", () => {
    assert.deepStrictEqual(testLocation("tests/test_render.py::TestDue::test_due_label[tomorrow]"),
      { file: "tests/test_render.py", name: "test_due_label" });
  });
  it("finds the line that defines a test, and line 0 when it is missing", () => {
    const text = "import pytest\n\n\ndef test_other():\n    pass\n\n\nasync def test_add_task(client):\n    ...\n";
    assert.strictEqual(definitionLine(text, "test_add_task"), 7);
    assert.strictEqual(definitionLine(text, "test_gone"), 0);
  });
  it("does not match a longer name that starts the same way", () => {
    assert.strictEqual(definitionLine("def test_add_task_twice():\n\ndef test_add_task():\n", "test_add_task"), 2);
  });
});
