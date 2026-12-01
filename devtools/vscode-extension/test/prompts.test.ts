import * as assert from "assert";
import { Question, callablesIn } from "../src/calls";
import type { RecordedFunction, RecordedRun } from "../src/cli";
import { Ask, BACK, askAll, askForCall, askForChanges, callsOf, promptFor, questionsFrom, recordedValues } from "../src/prompts";

const q = (name: string, value = ""): Question => ({ name, value, hint: "" });

/** Gives the answers in order, and keeps what each box showed. */
function script(...answers: Array<string | typeof BACK | undefined>) {
  const seen: string[] = [];
  const ask: Ask = async (question, step, total) => { seen.push(`${step}/${total} ${question.name}=${question.value}`); return answers.shift(); };
  return { ask, seen };
}

describe("askAll", () => {
  it("asks in order and returns every answer", async () => {
    const { ask, seen } = script("1", "2");
    assert.deepStrictEqual(await askAll([q("a"), q("b", "9")], ask), { a: "1", b: "2" });
    assert.deepStrictEqual(seen, ["1/2 a=", "2/2 b=9"]);
  });
  it("goes back to the question before, with the answer it had", async () => {
    const { ask, seen } = script("1", BACK, "3", "2");
    assert.deepStrictEqual(await askAll([q("a"), q("b")], ask), { a: "3", b: "2" });
    assert.deepStrictEqual(seen, ["1/2 a=", "2/2 b=", "1/2 a=1", "2/2 b="]);
  });
  it("keeps an answer that was emptied", async () => {
    const { ask, seen } = script("", BACK, "", "2");
    await askAll([q("a", "1"), q("b")], ask);
    assert.strictEqual(seen[2], "1/2 a=");
  });
  it("gives up on Escape, and says when they go back from the first question", async () => {
    assert.strictEqual(await askAll([q("a"), q("b")], script("1", undefined).ask), undefined);
    assert.strictEqual(await askAll([q("a")], script(BACK).ask), BACK);
  });
  it("asks nothing when there is nothing to ask", async () => {
    assert.deepStrictEqual(await askAll([], script().ask), {});
  });
});

describe("askForCall", () => {
  const [due] = callablesIn("def due(text, today=None):\n    pass\n");

  it("fills in recorded values and makes the call", async () => {
    const { ask, seen } = script("'tomorrow'", "");
    const call = await askForCall(due, { args: { text: { type: "str", repr: "'next week'" } } }, {}, ask);
    assert.deepStrictEqual(call, { answers: { text: "'tomorrow'", today: "" }, expression: "due('tomorrow')" });
    assert.deepStrictEqual(seen, ["1/2 text='next week'", "2/2 today="]);
  });
  it("offers the values you gave last time first", async () => {
    const { ask, seen } = script("1", "2");
    await askForCall(due, { args: { text: { type: "str", repr: "'next week'" } } }, { text: "'mine'" }, ask);
    assert.strictEqual(seen[0], "1/2 text='mine'");
  });
  it("makes no call on Escape or going back", async () => {
    assert.strictEqual(await askForCall(due, { args: {} }, {}, script("1", undefined).ask), undefined);
    assert.strictEqual(await askForCall(due, { args: {} }, {}, script(BACK).ask), BACK);
  });
});

describe("recordedValues", () => {
  const [f] = callablesIn("def f(a):\n    pass\n");
  const functions: RecordedFunction[] = [{ key: "m.py:f", path: "m.py", start: 1, end: 2, tests: ["t::a"] }];
  const row = { seq: 0, depth: 0, parent_seq: null, function: "m.py:f", args: { a: { type: "int", repr: "1" } }, ret: null, raised: null };
  const run: RecordedRun = { test: "t::a", steps: 1, truncated: false, repr_len: 80, call_seq: 0, teardown_seq: null, rows: [row] };

  it("reads the first call in the shortest test", async () => {
    assert.deepStrictEqual(await recordedValues(functions, "m.py", f, async () => run), { args: row.args, reprLen: 80 });
  });
  it("reads them for a decorated method too, whose lines start at the decorator", async () => {
    const [m] = callablesIn("class A:\n    @classmethod\n    def new(cls, a):\n        pass\n");
    const method = { key: "m.py:A.new", path: "m.py", start: 2, end: 4, tests: ["t::a"] };
    const called = { ...run, rows: [{ ...row, function: "m.py:A.new" }] };
    assert.deepStrictEqual((await recordedValues([method], "m.py", m, async () => called)).args, row.args);
    assert.deepStrictEqual((await recordedValues(functions, "m.py", m, async () => run)).args, {});
  });
  it("has none for a function no test runs, or when the run can't be read", async () => {
    assert.deepStrictEqual((await recordedValues([], "m.py", f, async () => run)).args, {});
    assert.deepStrictEqual((await recordedValues(functions, "m.py", f, async () => { throw new Error("x"); })).args, {});
  });
});

describe("promptFor", () => {
  it("names the parameter, and what leaving it empty does", () => {
    assert.deepStrictEqual(promptFor({ name: "n", value: "", default: "3", hint: "a recorded value" }),
      { prompt: "n: a recorded value. A Python expression.", placeholder: "empty for its default, 3" });
    assert.strictEqual(promptFor(q("n")).placeholder, "");
  });
});

describe("starting from a test", () => {
  const value = (repr: string) => ({ type: "x", repr });
  const row = (fn: string, args: Record<string, { type: string; repr: string }>, raised: string | null = null) =>
    ({ seq: 0, depth: 0, parent_seq: null, function: fn, args, ret: raised ? null : value("7"), raised });
  const add = row("m.py:S.add", { self: value("<m.S object at 0x1>"), store: value("<m.Store object at 0x1>"), title: value("'a'") });
  const run: RecordedRun = { test: "t::a", steps: 4, truncated: false, call_seq: 0, teardown_seq: null,
    rows: [add, row("m.py:other", {}), row("m.py:S.add", { title: value("''") }, "ValueError: x"), row("m.py:S.add.<locals>.<lambda>", {})] };

  it("lists the function's own calls, numbered as 'repomap call --nth' counts them", () => {
    assert.deepStrictEqual(callsOf(run, "m.py:S.add").map(({ nth, label, description }) => [nth, label, description]),
      [[1, "1. (store=<Store>, title='a')", "returned 7"], [2, "2. (title='')", "raised ValueError: x"]]);
  });
  it("asks for every argument but self, and says what is kept", () => {
    assert.deepStrictEqual(questionsFrom(add).map(q => [q.name, q.value, q.keep]), [["store", "", "<Store>"], ["title", "'a'", "'a'"]]);
    assert.strictEqual(promptFor(questionsFrom(add)[0]).placeholder, "empty to keep the test's own, <Store>");
  });
  it("sends only the values that were edited", async () => {
    assert.deepStrictEqual(await askForChanges(add, 300, script("", "'b'").ask), ["title='b'"]);
    assert.deepStrictEqual(await askForChanges(add, 300, script("", "'a'").ask), []);
  });
  it("sends nothing on Escape", async () => {
    assert.strictEqual(await askForChanges(add, 300, script("", undefined).ask), undefined);
  });
});
