// In the editor itself: a lens over each recorded function ("3 tests run this · show flow") and, on its 'def' line,
// a hover with the values its first recorded call took and gave back.
import * as vscode from "vscode";
import { functionAt, relativePath } from "./follow";
import { FlowPanel } from "./panel";
import { hoverMarkdown, testsLensTitle } from "./values";

export const SHOW_FUNCTION = "repomap.showFunction";
export const PICK_TEST = "repomap.pickTest";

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
