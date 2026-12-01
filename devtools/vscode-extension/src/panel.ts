// The Flow panel beside the terminal. The page inside it (media/host.js) asks for data by message; this side answers
// each message with one 'repomap flow ... --json' run in the folder that holds .repomap.
import * as vscode from "vscode";
import { runFlow } from "./cli";
import { makeNonce, panelHtml } from "./webview";

type Ask = { id: number; type: "tests" | "functions" } | { id: number; type: "run"; test: string };

export class FlowPanel implements vscode.WebviewViewProvider {
  static readonly viewId = "repomap.flow";
  private view?: vscode.WebviewView;

  constructor(private readonly extensionUri: vscode.Uri, private readonly root: () => string | undefined) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const uri = (name: string) => view.webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
    view.webview.html = panelHtml({
      cspSource: view.webview.cspSource, nonce: makeNonce(),
      d3: uri("d3.min.js"), flowJs: uri("flow.js"), flowCss: uri("flow.css"), panelCss: uri("panel.css"), hostJs: uri("host.js"),
    });
    view.webview.onDidReceiveMessage((message: Ask) => this.answer(message));
  }

  /** Re-read the recording, e.g. after 'repomap record' or 'repomap graph update' changed .repomap/graph.db. */
  reload(): void {
    this.view?.webview.postMessage({ type: "reload" });
  }

  /** Open the panel. */
  async show(): Promise<void> {
    await vscode.commands.executeCommand(`${FlowPanel.viewId}.focus`);
  }

  private async answer(message: Ask): Promise<void> {
    const root = this.root();
    const command = vscode.workspace.getConfiguration("repomap").get<string>("command", "repomap");
    try {
      if (!root) throw new Error("No folder in this workspace has a .repomap recording. Run 'repomap record', then 'repomap graph update'.");
      const data = await runFlow(command, root, message.type, message.type === "run" ? message.test : undefined);
      this.view?.webview.postMessage({ id: message.id, data });
    } catch (error) {
      this.view?.webview.postMessage({ id: message.id, error: (error as Error).message });
    }
  }
}
