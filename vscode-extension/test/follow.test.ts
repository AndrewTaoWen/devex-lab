import * as assert from "assert";
import * as path from "path";
import type { RecordedFunction } from "../src/cli";
import { codeLocation, findDefinition, functionAt, relativePath } from "../src/follow";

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

const CODE = `import functools

X = {
"def": 1,
}

@functools.cache
@other(
    1)
def parse(text,
          today=None,
):
    """Doc.

def parse(x): not real
    """
    return helper(text)  # it's fine

# a comment about Store

class Store:
    @property
    def size(self):
        return 1

    @size.setter
    def size(self, value):
        self.n = value

    async def add(self, title):
        def inner():
            return title

        return inner()


def add_twice(): pass


def add(): pass
`;
const codeAt = (qualname: string, near?: number) => {
  const d = findDefinition(CODE, qualname, near);
  return d && CODE.split("\n").slice(d.start, d.end).join("\n");
};

describe("findDefinition", () => {
  it("takes a decorated function whole: decorators, a signature over several lines, and a docstring at the margin", () => {
    const code = codeAt("parse")!;
    assert.ok(code.startsWith("@functools.cache\n@other(\n    1)\ndef parse(text,"));
    assert.ok(code.endsWith("return helper(text)  # it's fine"));
    assert.strictEqual(CODE.split("\n")[findDefinition(CODE, "parse")!.def], "def parse(text,");
  });
  it("finds a method by its class, and a function of the same name by itself", () => {
    assert.ok(codeAt("Store.add")!.startsWith("    async def add(self, title):"));
    assert.ok(codeAt("Store.add")!.endsWith("        return inner()"));
    assert.strictEqual(codeAt("add"), "def add(): pass");
  });
  it("finds a nested function", () => {
    assert.strictEqual(codeAt("Store.add.<locals>.inner"), "        def inner():\n            return title");
  });
  it("picks the definition nearest to the recorded line when a name is defined twice", () => {
    const first = findDefinition(CODE, "Store.size", 0)!, second = findDefinition(CODE, "Store.size", first.end + 2)!;
    assert.ok(codeAt("Store.size", 0)!.startsWith("    @property"));
    assert.ok(second.start > first.start && codeAt("Store.size", second.start)!.startsWith("    @size.setter"));
  });
  it("finds nothing for a name that isn't there, or only starts the same way", () => {
    assert.strictEqual(findDefinition(CODE, "gone"), undefined);
    assert.strictEqual(findDefinition(CODE, "Store.ad"), undefined);
  });
});

describe("codeLocation", () => {
  it("gives a recorded function's file and line", () => {
    assert.deepStrictEqual(codeLocation("taskboard/views.py:create_task", null, FUNCTIONS),
      { file: "src/taskboard/views.py", qualname: "create_task", near: 10 });
  });
  it("finds the file of a function no test calls from where the recorded ones live", () => {
    assert.deepStrictEqual(codeLocation("taskboard/extra.py:hint", "call::taskboard.extra:hint()", FUNCTIONS),
      { file: "src/taskboard/extra.py", qualname: "hint", near: 0 });
  });
  it("finds a test by its class and name, without parameters", () => {
    assert.deepStrictEqual(codeLocation("test", "tests/test_render.py::TestDue::test_due_label[a::b.c]", FUNCTIONS),
      { file: "tests/test_render.py", qualname: "TestDue.test_due_label", near: 0 });
  });
  it("has nothing for module-level code or for a run you started", () => {
    assert.strictEqual(codeLocation("taskboard/views.py:<module level>", null, FUNCTIONS), undefined);
    assert.strictEqual(codeLocation("test", "run::python x.py", FUNCTIONS), undefined);
  });
});
