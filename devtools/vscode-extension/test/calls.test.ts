import * as assert from "assert";
import { callOutcome, callSpec, callTemplate, callablesIn } from "../src/calls";

// shaped like the taskboard example: top-level functions, a class with methods, a nested helper
const SOURCE = `"""Tasks."""
from datetime import date


def parse_due(text, today):
    def helper(x):
        return x
    return helper(text)


async def fetch(url: str, *, timeout: float = 2.0, retries=3, **extra):
    pass


class TaskStore:
    def __init__(self):
        self.tasks = []

    def add(self, title, due=None, priority="normal"):
        return title

    @staticmethod
    def make(
        rows: dict[str, int],
        sort=lambda r: (r, 0),
    ):
        pass

    class Inner:
        def hidden(self):
            pass


def test_add():
    pass
`;

describe("callablesIn", () => {
  const found = callablesIn(SOURCE);

  it("finds top-level functions and methods of top-level classes, at their 'def' line", () => {
    assert.deepStrictEqual(found.map(f => [f.className ?? "", f.name, f.line]),
      [["", "parse_due", 4], ["", "fetch", 10], ["TaskStore", "__init__", 15], ["TaskStore", "add", 18],
       ["TaskStore", "make", 22], ["", "test_add", 33]]);
  });
  it("leaves out nested functions and nested classes' methods", () => {
    assert.ok(!found.some(f => f.name === "helper" || f.name === "hidden"));
  });
  it("lists what a caller passes, keeping defaults, even when the signature spans lines", () => {
    assert.deepStrictEqual(found.find(f => f.name === "fetch")!.params, ["url", "timeout=2.0", "retries=3"]);
    assert.deepStrictEqual(found.find(f => f.name === "make")!.params, ["rows", "sort=lambda r: (r, 0)"]);
    assert.deepStrictEqual(found.find(f => f.name === "__init__")!.params, []);
  });
});

describe("callTemplate", () => {
  const found = callablesIn(SOURCE), named = (name: string) => found.find(f => f.name === name)!;

  it("offers a call with the parameter names to fill in", () => {
    assert.strictEqual(callTemplate(named("parse_due")), "parse_due(text, today)");
  });
  it("makes the object first for a method, and calls the class for its constructor", () => {
    assert.strictEqual(callTemplate(named("add")), "TaskStore().add(title, due=None, priority=\"normal\")");
    assert.strictEqual(callTemplate(named("__init__")), "TaskStore()");
  });
  it("passes parameters after '*' by name", () => {
    const keywordOnly = callablesIn("def f(a, *, b, c=1):\n    pass\n")[0];
    assert.strictEqual(callTemplate(keywordOnly), "f(a, b=b, c=1)");
  });
});

describe("callSpec and callOutcome", () => {
  it("puts the file before the expression, as 'repomap call' takes it", () => {
    assert.strictEqual(callSpec("src/taskboard/forms.py", " parse_due('x', date.today()) "),
      "src/taskboard/forms.py:parse_due('x', date.today())");
  });
  it("says what came back or what was raised", () => {
    assert.strictEqual(callOutcome({ returned: { type: "int", repr: "400" } }), "returned 400");
    assert.strictEqual(callOutcome({ raised: "FormError: 'x' is not a date" }), "raised FormError: 'x' is not a date");
  });
});
