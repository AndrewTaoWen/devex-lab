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
