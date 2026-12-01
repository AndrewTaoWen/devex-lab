// repomap in VS Code: a Flow panel next to the terminal that follows a test's calls with the values that moved
// between functions. The data comes from the repomap CLI, run on demand; nothing stays running.
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { CALL_WITH_VALUES, PICK_TEST, RUN_WITH_VALUES, RecordedLenses, SHOW_FUNCTION, pickTest, runRecorded, runWithValues, runWithValuesHere } from "./editor";
import type { Callable } from "./calls";
import { FlowPanel } from "./panel";
import { Refresher, isProjectFile, runRefresh } from "./refresh";

/** The first workspace folder that has a recording (.repomap/graph.db), at its top or one level down. */
export function findRecording(): string | undefined {
  for (const folder of vscode.workspace.workspaceFolders || []) {
    const top = folder.uri.fsPath;
    if (fs.existsSync(path.join(top, ".repomap", "graph.db"))) return top;
    for (const entry of fs.readdirSync(top, { withFileTypes: true })) {
      const inner = path.join(top, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith(".") && fs.existsSync(path.join(inner, ".repomap", "graph.db"))) return inner;
    }
  }
  return undefined;
}

export function activate(context: vscode.ExtensionContext): void {
  const panel = new FlowPanel(context.extensionUri, findRecording, context.workspaceState);
  panel.runWith = call => void runRecorded(panel, context.workspaceState, findRecording(), call);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(FlowPanel.viewId, panel, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("repomap.showFlow", () => panel.show()),
    vscode.commands.registerCommand("repomap.reload", () => { panel.reload(); lenses.refresh(); }),
  );
  // lenses over recorded functions and values on hover, in Python files
  const lenses = new RecordedLenses(panel, findRecording);
  const python = { language: "python", scheme: "file" };
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(python, lenses),
    vscode.languages.registerHoverProvider(python, lenses),
    vscode.commands.registerCommand(SHOW_FUNCTION, (key: string, test?: string) => panel.showFunction(key, test)),
    vscode.commands.registerCommand(PICK_TEST, (key: string, tests: string[]) => pickTest(panel, key, tests)),
    vscode.commands.registerCommand(CALL_WITH_VALUES, (file: string, f: Callable) =>
      runWithValues(panel, context.workspaceState, findRecording(), file, f)),
    vscode.commands.registerCommand(RUN_WITH_VALUES, () => runWithValuesHere(panel, context.workspaceState, findRecording())),
  );
  // the panel follows the cursor to the function it is in (setting repomap.followCursor), a moment after it stops
  let pending: NodeJS.Timeout | undefined;
  context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(event => {
    if (!vscode.workspace.getConfiguration("repomap").get<boolean>("followCursor", true)) return;
    if (pending) clearTimeout(pending);
    pending = setTimeout(() => panel.follow(event.textEditor.document, event.selections[0].active.line), 250);
  }));
  // with repomap.refreshOnSave, saving a project file re-traces the tests that run it, once the saves stop; the watchers
  // below then reload the panel
  const setting = <T>(name: string, fallback: T) => vscode.workspace.getConfiguration("repomap").get<T>(name, fallback);
  const refresher = new Refresher(async () => {
    const root = findRecording();
    if (root) await runRefresh(setting("command", "repomap"), root);
  }, status => panel.showRefresh(status));
  const followSetting = () => refresher.setOn(setting("refreshOnSave", false));
  followSetting();
  context.subscriptions.push(refresher,
    vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration("repomap.refreshOnSave")) followSetting(); }),
    vscode.workspace.onDidSaveTextDocument(document => {
      const root = findRecording();
      if (root && isProjectFile(root, document.uri.fsPath)) refresher.saved();
    }));
  // a new recording (repomap record / graph update) or a new run (repomap call in a terminal) reloads the panel
  for (const pattern of ["**/.repomap/graph.db", "**/.repomap/runs.json"]) {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    watcher.onDidChange(() => { panel.reload(); lenses.refresh(); });
    watcher.onDidCreate(() => { panel.reload(); lenses.refresh(); });
    context.subscriptions.push(watcher);
  }
}

export function deactivate(): void {}
