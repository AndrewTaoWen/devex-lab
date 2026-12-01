// In the editor itself: a lens over each recorded function ("3 tests run this · show flow"), "run with values…" over
// every function you can call on its own, and, on a recorded function's 'def' line, a hover with the values its
// first recorded call took and gave back.
import * as path from "path";
import * as vscode from "vscode";
import { Callable, answerProblem, callOutcome, callSpec, callTemplate, callablesIn } from "./calls";
import { CallResult, runCall, runCallFrom } from "./cli";
import { findDefinition, functionAt, relativePath } from "./follow";
import { FlowPanel, RecordedCall } from "./panel";
import { Ask, BACK, askForCall, askForChanges, callsOf, nameOf, promptFor, recordedAs, recordedValues } from "./prompts";
import { hoverMarkdown, testsLensTitle } from "./values";

export const SHOW_FUNCTION = "repomap.showFunction";
export const PICK_TEST = "repomap.pickTest";
export const CALL_WITH_VALUES = "repomap.callWithValues";
export const RUN_WITH_VALUES = "repomap.runWithValues";

export class RecordedLenses implements vscode.CodeLensProvider, vscode.HoverProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor(private readonly panel: FlowPanel, private readonly root: () => string | undefined) {}

  /** A new recording: lenses are worked out again. */
  refresh(): void {
    this.changed.fire();
  }

  private async functionsIn(document: vscode.TextDocument) {
    const root = this.root();
    const file = root && relativePath(root, document.uri.fsPath);
    if (!root || !file) return { file: undefined, functions: [] };
    return { file, functions: await this.panel.recordedFunctions(root).catch(() => []) };
  }

  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    if (!vscode.workspace.getConfiguration("repomap").get<boolean>("codeLens", true)) return [];
    const { file, functions } = await this.functionsIn(document);
    const lenses: vscode.CodeLens[] = [];
    if (file) {  // any top-level function or method can be called with values you choose, tested or not
      for (const f of callablesIn(document.getText()).filter(f => !f.name.startsWith("test_"))) {  // not the tests themselves
        const range = new vscode.Range(f.line, 0, f.line, 0);
        lenses.push(new vscode.CodeLens(range, { title: "run with values…", command: CALL_WITH_VALUES, arguments: [file, f],
          tooltip: "Call this function with values you choose, and follow the call in the Flow panel" }));
      }
    }
    for (const f of functions) {
      if (f.path !== file) continue;
      const range = new vscode.Range(f.start - 1, 0, f.start - 1, 0);
      lenses.push(new vscode.CodeLens(range, { title: testsLensTitle(f), command: PICK_TEST, arguments: [f.key, f.tests], tooltip: "Pick a test to follow through this function" }));
      lenses.push(new vscode.CodeLens(range, { title: "show flow", command: SHOW_FUNCTION, arguments: [f.key, f.tests[0]], tooltip: `Its first call in ${f.tests[0]}` }));
    }
    return lenses;
  }

  async provideHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
    const { file, functions } = await this.functionsIn(document);
    const found = file ? functionAt(functions, file, position.line + 1) : undefined;
    if (!found || found.start !== position.line + 1) return undefined;  // only on the 'def' line
    const run = await this.panel.recordedRun(found.tests[0])?.catch(() => undefined);
    const text = run && hoverMarkdown(found, run, SHOW_FUNCTION);
    if (!text) return undefined;
    const markdown = new vscode.MarkdownString(text);
    markdown.isTrusted = { enabledCommands: [SHOW_FUNCTION] };
    return new vscode.Hover(markdown);
  }
}

/** The lens "N tests run this": pick one, and the panel shows the function's first call in it. */
export async function pickTest(panel: FlowPanel, key: string, tests: string[]): Promise<void> {
  const picked = await vscode.window.showQuickPick(tests.map(test => ({ label: test.split("::").slice(1).join("::"), description: test.split("::")[0], test })),
    { placeHolder: "Follow which test through this function? (fewest calls first)" });
  if (picked) await panel.showFunction(key, picked.test);
}

const FILL_IN = "Fill in its parameters";
const repomap = () => vscode.workspace.getConfiguration("repomap").get<string>("command", "repomap");

/** One question, in an input box. Escape gives up; leaving the window doesn't, so you can look something up. */
const askIn = (title: string): Ask => (question, step, total) => new Promise(resolve => {
  const box = vscode.window.createInputBox(), { prompt, placeholder } = promptFor(question);
  Object.assign(box, { title, step, totalSteps: total, value: question.value, prompt, placeholder, ignoreFocusOut: true,
    buttons: [vscode.QuickInputButtons.Back] });
  box.onDidTriggerButton(() => { resolve(BACK); box.hide(); });
  box.onDidChangeValue(() => { box.validationMessage = undefined; });
  box.onDidAccept(() => {
    box.validationMessage = answerProblem(question, box.value);
    if (!box.validationMessage) { resolve(box.value); box.hide(); }
  });
  box.onDidHide(() => { resolve(undefined); box.dispose(); });  // after an answer, this changes nothing
  box.show();
});

/** Let 'repomap call' trace a call, and show it in the Flow panel. */
async function trace(panel: FlowPanel, label: string, run: () => Promise<CallResult>, instead?: () => Promise<unknown>): Promise<void> {
  try {
    const call = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "repomap: tracing your call" }, run);
    await panel.showRun(call.name);
    vscode.window.setStatusBarMessage(`repomap: ${label} ${callOutcome(call.result)} (${call.steps} calls)`, 10000);
  } catch (error) {
    const message = `repomap: ${(error as Error).message.replace(/^repomap call: /, "")}`;
    if (!instead) { vscode.window.showWarningMessage(message); return; }
    if (await vscode.window.showWarningMessage(message, FILL_IN)) await instead();
  }
}

/** The lens "run with values…": choose how to give the values, then trace the call. */
export async function runWithValues(panel: FlowPanel, memory: vscode.Memento, root: string | undefined, file: string,
                                    f: Callable): Promise<void> {
  if (!root) return;
  const found = recordedAs(await panel.recordedFunctions(root).catch(() => []), file, f);
  const tests = found?.tests ?? [];
  for (;;) {
    const modes = [
      ...(found && tests.length ? [{ label: "Start from a test", description: "keep its values, change the ones you like",
        run: () => fromTest(panel, root, found.key, tests, () => fillIn(panel, memory, root, file, f)) }] : []),
      { label: FILL_IN, description: "one at a time", run: () => fillIn(panel, memory, root, file, f) },
      { label: "Type the whole call", description: callTemplate(f), run: () => typeCall(panel, memory, root, file, f) },
    ];
    const mode = await vscode.window.showQuickPick(modes, { title: `Run ${nameOf(f)} with values`, 
      placeHolder: tests.length ? "How do you want to give the values?" : "No recorded test calls it, so give the values yourself" });
    if (!mode || await mode.run() !== BACK) return;
  }
}

/** The command: the function the cursor is in, or one picked from the file. */
export async function runWithValuesHere(panel: FlowPanel, memory: vscode.Memento, root: string | undefined): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const file = root && editor?.document.languageId === "python" ? relativePath(root, editor.document.uri.fsPath) : undefined;
  if (!editor || !file) {
    vscode.window.showWarningMessage("repomap: open a Python file of the recorded project first.");
    return;
  }
  const text = editor.document.getText(), line = editor.selection.active.line;
  const functions = callablesIn(text).filter(f => !f.name.startsWith("test_"));
  const here = functions.find(f => {
    const found = findDefinition(text, nameOf(f), f.line);
    return found && found.start <= line && line < found.end;
  });
  const f = here ?? (await vscode.window.showQuickPick(functions.map(f => ({ label: nameOf(f), description: callTemplate(f), f })),
    { placeHolder: "Run which function?" }))?.f;
  if (f) await runWithValues(panel, memory, root, file, f);
}

/** The panel's "Run with values…": that call with other values; from a run you started, the function's own ways. */
export async function runRecorded(panel: FlowPanel, memory: vscode.Memento, root: string | undefined, call: RecordedCall): Promise<void> {
  if (!root) return;
  const { key, nth, test } = call, qualname = key.slice(key.indexOf(":") + 1);
  const found = (await panel.recordedFunctions(root).catch(() => [])).find(f => f.key === key);
  const text = found && await Promise.resolve(vscode.workspace.openTextDocument(path.join(root, found.path))).then(d => d.getText(), () => undefined);
  const f = text === undefined ? undefined : callablesIn(text).find(f => nameOf(f) === qualname);
  if (test) await fromTest(panel, root, key, [test], found && f && (() => fillIn(panel, memory, root, found.path, f)), nth);
  else if (found && f) await runWithValues(panel, memory, root, found.path, f);
  else vscode.window.showWarningMessage(`repomap: couldn't find ${qualname} as a function you can call.`);
}

/** Pick a test that calls the function, and which of its calls; then keep or change each value. The test runs again up
 *  to that call, so what you keep is its own objects. When that can't be done, 'fill' is offered. */
async function fromTest(panel: FlowPanel, root: string, key: string, tests: string[], fill?: () => Promise<unknown>,
                        nth?: number): Promise<typeof BACK | void> {
  const title = `Run ${key.slice(key.indexOf(":") + 1)} with values from a test`;
  const test = tests.length === 1 ? tests[0] : (await vscode.window.showQuickPick(
    tests.map(test => ({ label: test.split("::").slice(1).join("::"), description: test.split("::")[0], test })),
    { title, placeHolder: "Start from which test? (fewest calls first)" }))?.test;
  if (!test) return;
  const run = await panel.recordedRun(test)?.catch(() => undefined);
  const calls = run ? callsOf(run, key) : [];
  if (!calls.length) {
    vscode.window.showWarningMessage(`repomap: couldn't read its calls in ${test}.`);
    return;
  }
  const call = nth ? calls[nth - 1] : calls.length === 1 ? calls[0] : await vscode.window.showQuickPick(calls, { title, placeHolder: "Which of its calls?" });
  if (!call) return;
  const set = await askForChanges(call.row, run?.repr_len, askIn(title));
  if (!set || set === BACK) return set;
  const label = `${key.slice(key.indexOf(":") + 1)}(${set.join(", ")})`;
  await trace(panel, label, () => runCallFrom(repomap(), root, { test, key, nth: call.nth, set }), fill);
}

/** Ask for each parameter. What you answer is offered next time, also when the call fails. */
async function fillIn(panel: FlowPanel, memory: vscode.Memento, root: string, file: string, f: Callable): Promise<typeof BACK | void> {
  const remembered = `answers:${file}:${nameOf(f)}`;
  const recorded = await recordedValues(await panel.recordedFunctions(root).catch(() => []), file, f, test => panel.recordedRun(test));
  const call = await askForCall(f, recorded, memory.get(remembered, {}), askIn(`Run ${nameOf(f)} with values`));
  if (!call || call === BACK) return call;
  await memory.update(remembered, call.answers);
  await trace(panel, call.expression, () => runCall(repomap(), root, callSpec(file, call.expression)));
}

/** Edit the whole call: the last one you ran here, or one with the parameter names. */
async function typeCall(panel: FlowPanel, memory: vscode.Memento, root: string, file: string, f: Callable): Promise<void> {
  const remembered = `call:${file}:${f.className ?? ""}.${f.name}`;
  const template = callTemplate(f);
  const expression = await vscode.window.showInputBox({
    title: `Run ${nameOf(f)} with values`,
    prompt: "A Python expression. The module's names are in scope, plus its top package and date, datetime, timedelta.",
    value: memory.get<string>(remembered, template),
    valueSelection: [0, 0],
  });
  if (!expression?.trim()) return;
  await memory.update(remembered, expression);
  await trace(panel, expression.trim(), () => runCall(repomap(), root, callSpec(file, expression)));
}
