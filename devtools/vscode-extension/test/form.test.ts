import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";

type Answer = { data?: unknown; error?: string };
type Asked = { type: string; extra: Record<string, unknown>; reply: (answer: Answer) => void };

/** media/form.js without a page: the questions it asks are answered by 'answers', or by hand when there is none. */
function load(answers: Record<string, Answer | ((extra: any) => Answer)> = {}) {
  const window: any = {}, asked: Asked[] = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "..", "media", "form.js"), "utf8"), { window, Map, Object, Promise });
  const form = window.RepomapForm.create((type: string, extra: Record<string, unknown> = {}) => new Promise<Answer>(reply => {
    asked.push({ type, extra: JSON.parse(JSON.stringify(extra)), reply });
    const answer = answers[type];
    if (answer) reply(typeof answer === "function" ? answer(extra) : answer);
  }), () => {});
  return { form, asked, page: window.RepomapForm, types: () => asked.map(a => a.type) };
}
const CALLS = [{ key: "m.py:f", nth: 1, row: 0, label: "f, call 1 of 2", note: "" }, { key: "m.py:f", nth: 2, row: 3, label: "f, call 2 of 2", note: "" }];
const FIELDS = [{ name: "store", value: "", default: "", keep: "<Store>", hint: "can be kept" }, { name: "n", value: "2", default: "", keep: "2", hint: "the test's value" }];
const TEST = { testCalls: { data: CALLS }, testFields: { data: FIELDS }, runTest: { data: { name: "call::x", outcome: "returned 7" } } };

async function picked(answers: Parameters<typeof load>[0] = TEST) {
  const h = load(answers);
  await h.form.setTest("t::a");
  await h.form.pickCall("m.py:f", 2);
  return h;
}

describe("the tabs", () => {
  it("keep what you typed when you switch, and when the recording is read again", async () => {
    const { form } = await picked();
    form.setTestValue("n", "9");
    form.show("function");
    form.show("test");
    await form.reload();
    assert.deepStrictEqual([form.tab, form.test.values.n, form.test.call.nth], ["test", "9", 2]);
  });
  it("fold the fields away, but not an answer", async () => {
    const { form, page } = await picked({ ...TEST, runTest: { error: "no" } });
    await form.runTest();
    form.fold();
    assert.ok(!page.testHtml(form).includes("<input") && page.testHtml(form).includes("no"));
    form.fold();
    assert.ok(page.testHtml(form).includes("<input"));
  });
});

describe("the test form", () => {
  it("has no fields until a call is picked, and none for the whole test", async () => {
    const { form, page } = load(TEST);
    await form.setTest("t::a");
    assert.strictEqual(page.testHtml(form), "");
    await form.pickCall("m.py:f", 2);
    assert.ok(page.testHtml(form).includes('data-name="n" value="2"') && page.testHtml(form).includes('placeholder="keep &lt;Store&gt;"'));
    await form.pickCall(undefined, undefined);
    assert.strictEqual(page.testHtml(form), "");
  });
  it("says which values changed; an emptied one is the test's own again", async () => {
    const { form, page } = await picked();
    assert.match(page.testSummary(form), /^Nothing changed/);
    form.setTestValue("n", "3");
    assert.match(page.testSummary(form), /^1 value changed/);
    assert.ok(page.testHtml(form).includes("the test passed 2"));
    form.setTestValue("n", " ");
    assert.match(page.testSummary(form), /^Nothing changed/);
  });
  it("runs the picked call with the values, and says what came back", async () => {
    const { form, asked, page } = await picked();
    form.setTestValue("n", "3");
    await form.runTest();
    assert.deepStrictEqual(asked[asked.length - 1].extra, { test: "t::a", key: "m.py:f", nth: 2, values: { store: "", n: "3" } });
    assert.ok(page.testHtml(form).includes("returned 7"));
  });
  it("shows an error under the fields and keeps what was typed", async () => {
    const { form, page } = await picked({ ...TEST, runTest: { error: "n=<: not an expression" } });
    form.setTestValue("n", "<");
    await form.runTest();
    const html = page.testHtml(form);
    assert.ok(html.includes("n=&lt;: not an expression") && html.includes('value="&lt;"') && !html.includes("disabled"));
  });
  it("doesn't run twice at once", async () => {
    const { form, types, page } = await picked({ testCalls: TEST.testCalls, testFields: TEST.testFields });
    void form.runTest();
    void form.runTest();
    assert.strictEqual(types().filter(type => type === "runTest").length, 1);
    assert.ok(page.testHtml(form).includes("Running…"));
  });
  it("resets to the test's values", async () => {
    const { form } = await picked();
    form.setTestValue("n", "3");
    form.reset();
    assert.strictEqual(form.test.values.n, "2");
  });
  it("stays on its test when a run you started is shown", async () => {
    const { form } = await picked();
    await form.setTest("call::m:f(1)");
    assert.deepStrictEqual([form.test.test, form.test.call.nth], ["t::a", 2]);
  });
  it("goes along when the map moves to another test, but not while a call is picked", async () => {
    const { form } = load(TEST);
    await form.follow("t::a");
    await form.follow("t::b");
    assert.strictEqual(form.test.test, "t::b");
    await form.pickCall("m.py:f", 2);
    form.setTestValue("n", "9");
    await form.follow("t::c");
    assert.deepStrictEqual([form.test.test, form.test.values.n], ["t::b", "9"]);
  });
  it("drops an answer that comes after another test or call was picked", async () => {
    const { form, asked } = load();
    void form.setTest("t::a");
    void form.setTest("t::b");
    asked[1].reply({ data: CALLS });
    asked[0].reply({ data: [] });
    await new Promise(setImmediate);
    assert.deepStrictEqual([form.test.test, form.test.calls.length], ["t::b", 2]);
  });
  it("lets go of a call the test no longer makes, and says so", async () => {
    let calls = CALLS;
    const { form, page } = await picked({ ...TEST, testCalls: () => ({ data: calls }) });
    calls = CALLS.slice(0, 1);
    await form.reload();
    assert.strictEqual(form.test.call, null);
    assert.match(page.testHtml(form), /no longer makes this call/);
  });
});

describe("the function form", () => {
  const LIST = [{ file: "src/b.py", name: "Board.drop", label: "Board.drop", note: "src/b.py" }];
  const DROP = [{ name: "self", value: "Board()", hint: "the Board to call it on" }, { name: "column", value: "2", hint: "a recorded value" },
    { name: "piece", value: "", default: '"X"', hint: "" }];
  const FN = { callables: { data: LIST }, functionFields: { data: { fields: DROP, call: "Board().drop(2)", edited: false } },
    callText: (extra: { values: Record<string, string> }) => ({ data: extra.values.column ? { call: `Board().drop(${extra.values.column})` } : { call: "Board().drop()", problem: "column needs a value" } }),
    runFunction: { data: { name: "call::x", outcome: "returned 7" } } };
  async function chosen(answers: Parameters<typeof load>[0] = FN) {
    const h = load(answers);
    await h.form.loadFunctions();
    await h.form.pickFunction("src/b.py", "Board.drop");
    return h;
  }

  it("shows each parameter with its default, the object a method is called on, and the call", async () => {
    const { form, page } = await chosen();
    const html = page.functionHtml(form);
    assert.ok(html.includes('data-name="self" value="Board()"') && html.includes("default &quot;X&quot;") && html.includes('value="Board().drop(2)"'));
  });
  it("works for a function no test runs, and one that takes nothing", async () => {
    const { form, page } = await chosen({ ...FN, functionFields: { data: { fields: [], call: "hint()", edited: false } }, callText: { data: { call: "hint()" } } });
    await form.runFunction();
    assert.ok(page.functionHtml(form).includes("returned 7"));
  });
  it("writes the call again as a field changes, and runs it", async () => {
    const { form, asked } = await chosen();
    form.setFunctionValue("column", "4");
    await form.runFunction();
    assert.deepStrictEqual(asked[asked.length - 1].extra, { file: "src/b.py", name: "Board.drop", values: { self: "Board()", column: "4", piece: "" }, call: "Board().drop(4)" });
  });
  it("says what is missing and runs nothing", async () => {
    const { form, page, types } = await chosen();
    await form.setFunctionValue("column", "");
    await form.runFunction();
    assert.ok(page.functionHtml(form).includes("column needs a value") && !types().includes("runFunction"));
  });
  it("runs a call you edited as it is, until a field changes again", async () => {
    const { form, asked } = await chosen();
    form.setCall("Board(x).drop(1)");
    await form.runFunction();
    assert.strictEqual(asked[asked.length - 1].extra.call, "Board(x).drop(1)");
    await form.setFunctionValue("column", "5");
    assert.strictEqual(form.fn.call, "Board().drop(5)");
  });
  it("isn't undone by an answer that comes after you edited the call", async () => {
    const { form, asked } = await chosen({ callables: FN.callables, functionFields: FN.functionFields });
    void form.setFunctionValue("column", "5");
    form.setCall("mine()");
    asked.filter(a => a.type === "callText").forEach(a => a.reply({ data: { call: "theirs()" } }));
    await new Promise(setImmediate);
    assert.strictEqual(form.fn.call, "mine()");
  });
  it("shows an error under the fields and keeps what was typed", async () => {
    const { form, page } = await chosen({ ...FN, runFunction: { error: "no module src.b" } });
    await form.setFunctionValue("column", "4");
    await form.runFunction();
    assert.ok(page.functionHtml(form).includes("no module src.b") && page.functionHtml(form).includes('value="4"'));
  });
  it("says why the functions can't be listed", async () => {
    const { form, page } = load({ callables: { error: "No recording." } });
    await form.loadFunctions();
    assert.ok(page.functionHtml(form).includes("No recording."));
  });
  it("is kept beside the test form: switching tabs loses neither", async () => {
    const { form } = await chosen({ ...FN, ...TEST });
    await form.setTest("t::a");
    await form.pickCall("m.py:f", 2);
    form.setTestValue("n", "9");
    await form.setFunctionValue("column", "4");
    form.show("function"); form.show("test");
    assert.deepStrictEqual([form.test.values.n, form.fn.values.column], ["9", "4"]);
  });
});

describe("opening the forms from elsewhere", () => {
  const FN = { callables: { data: [] }, functionOf: { data: { file: "src/b.py", name: "f" } }, callText: { data: { call: "f(1)" } },
    functionFields: { data: { fields: [{ name: "a", value: "1", hint: "" }], call: "f(1)", edited: false } } };
  it("a call in the map: the test form, unfolded, with that call picked", async () => {
    const { form } = load(TEST);
    form.show("function");
    form.fold();
    await form.openCall("t::a", "m.py:f", 2);
    assert.deepStrictEqual([form.tab, form.folded, form.test.test, form.test.call.nth, form.test.values.n], ["test", false, "t::a", 2, "2"]);
  });
  it("a call that can't be made again: says so", async () => {
    const { form, page } = load(TEST);
    await form.openCall("t::a", "m.py:<module>", 1);
    assert.match(page.testHtml(form), /can't be made again/);
  });
  it("a function in the editor: the function form, filled in, also when it isn't in the list", async () => {
    const { form } = load(FN);
    await form.openFunction("src/b.py", "f");
    assert.deepStrictEqual([form.tab, form.fn.picked.label, form.fn.values.a, form.fn.call], ["function", "f", "1", "f(1)"]);
  });
  it("a call in a run you started: the function form", async () => {
    const { form, asked } = load(FN);
    await form.openFunctionOf("b.py:f");
    assert.deepStrictEqual([form.tab, form.fn.picked.name, asked[0].extra], ["function", "f", { key: "b.py:f" }]);
  });
  it("a function that can't be called on its own: says so", async () => {
    const { form, page } = load({ ...FN, functionOf: { data: null } });
    await form.openFunctionOf("b.py:f");
    assert.match(page.functionHtml(form), /f can&?.*t be called on its own/);
  });
  it("offers the function form when a test's call is refused, and only then", async () => {
    const { form, page } = await picked({ ...TEST, runTest: { error: "can't call it: it uses super()" } });
    assert.ok(!page.testHtml(form).includes("instead"));
    await form.runTest();
    assert.ok(page.testHtml(form).includes('data-act="instead"'));
  });
});
