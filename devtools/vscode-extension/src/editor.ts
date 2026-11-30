// In the editor itself: a lens over each recorded function ("3 tests run this · show flow"), "run with values…" over
// every function you can call on its own, and, on a recorded function's 'def' line, a hover with the values its
// first recorded call took and gave back.
import * as vscode from "vscode";
import { Callable, callOutcome, callSpec, callTemplate, callablesIn } from "./calls";
import { runCall } from "./cli";
import { functionAt, relativePath } from "./follow";
import { FlowPanel } from "./panel";
import { hoverMarkdown, testsLensTitle } from "./values";

export const SHOW_FUNCTION = "repomap.showFunction";
export const PICK_TEST = "repomap.pickTest";
export const CALL_WITH_VALUES = "repomap.callWithValues";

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
          tooltip: "Call this function with values you type, and follow the call in the Flow panel" }));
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

/** The lens "run with values…": edit the call (the last one you ran here, or one with the parameter names), let
 *  'repomap call' trace it, and show it in the Flow panel. */
export async function callWithValues(panel: FlowPanel, memory: vscode.Memento, root: string | undefined, file: string,
                                     f: Callable): Promise<void> {
  if (!root) return;
  const remembered = `call:${file}:${f.className ?? ""}.${f.name}`;
  const template = callTemplate(f);
  const expression = await vscode.window.showInputBox({
    title: `Run ${f.className ? f.className + "." : ""}${f.name} with values`,
    prompt: "A Python expression. The module's names are in scope, plus its top package and date, datetime, timedelta.",
    value: memory.get<string>(remembered, template),
    valueSelection: [0, 0],
  });
  if (!expression?.trim()) return;
  await memory.update(remembered, expression);
  const command = vscode.workspace.getConfiguration("repomap").get<string>("command", "repomap");
  try {
    const call = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "repomap: tracing your call" },
      () => runCall(command, root, callSpec(file, expression)));
    await panel.showRun(call.name);
    vscode.window.setStatusBarMessage(`repomap: ${expression.trim()} ${callOutcome(call.result)} (${call.steps} calls)`, 10000);
  } catch (error) {
    vscode.window.showWarningMessage(`repomap: ${(error as Error).message}`);
  }
}
