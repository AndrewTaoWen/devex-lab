// The Flow panel's page. It loads the same flow.js and flow.css as the browser page, and gives them colours from
// the editor's own theme (--vscode-* variables), so the panel matches whatever theme is in use. The fallbacks are
// VS Code's Dark Modern colours.

export interface PanelAssets {
  /** Where the webview may load scripts and styles from (webview.cspSource). */
  cspSource: string;
  /** A fresh random string for the script nonce. */
  nonce: string;
  d3: string;
  flowJs: string;
  flowCss: string;
  panelCss: string;
  formJs: string;
  hostJs: string;
}

/** The colour tokens flow.css uses, mapped to the editor theme. */
export const THEME_TOKENS: Record<string, string> = {
  "--bg": "var(--vscode-panel-background, #181818)",
  "--panel": "var(--vscode-editor-background, #1f1f1f)",
  "--fg": "var(--vscode-foreground, #cccccc)",
  "--muted": "var(--vscode-descriptionForeground, #9d9d9d)",
  "--line": "var(--vscode-panel-border, #2b2b2b)",
  "--accent": "var(--vscode-descriptionForeground, #9d9d9d)",
  "--accent-soft": "var(--vscode-list-hoverBackground, #2a2d2e)",
  "--focus": "var(--vscode-focusBorder, #0078d4)",
  "--empty": "var(--vscode-disabledForeground, #6e7681)",
  "--add": "var(--vscode-debugTokenExpression-string, #89d185)",
  "--un": "var(--vscode-errorForeground, #f14c4c)",
  "--setup": "var(--vscode-symbolIcon-classForeground, #4ec9b0)",
  "--setup-soft": "color-mix(in srgb, var(--setup) 14%, transparent)",
  "--cur": "var(--vscode-editorWarning-foreground, #e2c08d)",
  "--cur-soft": "var(--vscode-editor-stackFrameHighlightBackground, #3a3221)",
  "--fn": "var(--vscode-symbolIcon-functionForeground, #dcdcaa)",
  "--var": "var(--vscode-debugTokenExpression-name, #9cdcfe)",
  "--mono": "var(--vscode-editor-font-family, Menlo, Consolas, monospace)",
  "--sans": "var(--vscode-font-family, -apple-system, 'Segoe UI', system-ui, sans-serif)",
};

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

export function panelHtml(a: PanelAssets): string {
  const tokens = Object.entries(THEME_TOKENS).map(([name, value]) => `${name}: ${value};`).join(" ");
  // scripts run only with the nonce; styles and fonts only from the extension; no network
  const csp = [
    "default-src 'none'",
    `style-src ${a.cspSource} 'unsafe-inline'`,
    `font-src ${a.cspSource}`,
    `img-src ${a.cspSource} data:`,
    `script-src 'nonce-${a.nonce}'`,
  ].join("; ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Repomap flow</title>
<style>:root { ${tokens} }</style>
<link rel="stylesheet" href="${esc(a.flowCss)}">
<link rel="stylesheet" href="${esc(a.panelCss)}">
</head>
<body>
<div id="flow">
  <div class="form">
    <div class="formtabs">
      <div role="tablist" id="formtabs" aria-label="Where the input comes from">
        <button role="tab" id="tabtest" aria-controls="formtest">From a test</button>
        <button role="tab" id="tabfunction" aria-controls="formfunction">From a function</button>
      </div>
      <button id="formfold" aria-controls="formtest formfunction" hidden></button>
      <div class="refresh"><label><input type="checkbox" id="refreshon"> Refresh on save</label><span id="refreshnote" role="status"></span></div>
    </div>
    <div role="tabpanel" id="formtest" aria-labelledby="tabtest">
      <div class="formpick"><div class="rgbar" id="flbar"></div><div class="rgbar" id="callbox"></div></div>
      <div id="testfields"></div>
    </div>
    <div role="tabpanel" id="formfunction" aria-labelledby="tabfunction" hidden><p class="note">To run a function, click "run with values…" above it in the editor.</p></div>
  </div>
  <div class="rgbar" id="flstrip"></div>
  <p class="legend" id="legend"></p>
  <div class="flsplit">
    <div class="flbox" id="flbox"></div>
    <div class="flside">
      <div class="rpstep" id="flstep"></div>
      <ol class="flsteps" id="flsteps" aria-label="Every call, in order"></ol>
    </div>
  </div>
</div>
<script nonce="${a.nonce}" src="${esc(a.d3)}"></script>
<script nonce="${a.nonce}" src="${esc(a.flowJs)}"></script>
<script nonce="${a.nonce}" src="${esc(a.formJs)}"></script>
<script nonce="${a.nonce}" src="${esc(a.hostJs)}"></script>
</body>
</html>`;
}

/** A random string for the script nonce. */
export function makeNonce(random: () => number = Math.random): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 32 }, () => letters[Math.floor(random() * letters.length)]).join("");
}
