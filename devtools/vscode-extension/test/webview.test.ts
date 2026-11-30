import * as assert from "assert";
import { makeNonce, panelHtml, THEME_TOKENS } from "../src/webview";

const ASSETS = {
  cspSource: "vscode-webview://abc", nonce: "N0nce", d3: "res/d3.min.js", flowJs: "res/flow.js",
  flowCss: "res/flow.css", panelCss: "res/panel.css", hostJs: "res/host.js",
};

describe("panelHtml", () => {
  const html = panelHtml(ASSETS);

  it("loads the shared Flow script and styles, then the panel's own host script", () => {
    const scripts = [...html.matchAll(/<script nonce="N0nce" src="([^"]+)"/g)].map(m => m[1]);
    assert.deepStrictEqual(scripts, ["res/d3.min.js", "res/flow.js", "res/host.js"]);
    assert.ok(html.includes('href="res/flow.css"') && html.includes('href="res/panel.css"'));
  });

  it("lets only its own scripts run and loads nothing from the network", () => {
    const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)![1];
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(csp.includes("script-src 'nonce-N0nce'"));
    assert.ok(!/https?:/.test(csp));
  });

  it("has the elements the Flow view draws into", () => {
    for (const id of ["flbar", "flbox", "flstep", "flsteps", "legend"]) assert.ok(html.includes(`id="${id}"`), id);
  });

  it("takes every colour from the editor theme, with Dark Modern as the fallback", () => {
    for (const [name, value] of Object.entries(THEME_TOKENS)) {
      assert.ok(html.includes(`${name}: ${value};`), name);
    }
    const flowTokens = ["--bg", "--panel", "--fg", "--muted", "--line", "--cur", "--cur-soft", "--fn", "--var", "--setup", "--mono"];
    for (const name of flowTokens) assert.ok(name in THEME_TOKENS, name);
    assert.ok(THEME_TOKENS["--cur"].includes("--vscode-"));
  });
});

describe("makeNonce", () => {
  it("makes a 32-character nonce of letters and digits", () => {
    const nonce = makeNonce();
    assert.match(nonce, /^[A-Za-z0-9]{32}$/);
    assert.notStrictEqual(nonce, makeNonce());
  });
});
