import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";
import { makeNonce, panelHtml, THEME_TOKENS } from "../src/webview";

const ASSETS = {
  cspSource: "vscode-webview://abc", nonce: "N0nce", d3: "res/d3.min.js", flowJs: "res/flow.js",
  flowCss: "res/flow.css", panelCss: "res/panel.css", formJs: "res/form.js", hostJs: "res/host.js",
};

describe("panelHtml", () => {
  const html = panelHtml(ASSETS);

  it("loads the shared Flow script and styles, then the panel's own scripts", () => {
    const scripts = [...html.matchAll(/<script nonce="N0nce" src="([^"]+)"/g)].map(m => m[1]);
    assert.deepStrictEqual(scripts, ["res/d3.min.js", "res/flow.js", "res/form.js", "res/host.js"]);
    assert.ok(html.includes('href="res/flow.css"') && html.includes('href="res/panel.css"'));
  });

  it("lets only its own scripts run and loads nothing from the network", () => {
    const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)![1];
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(csp.includes("script-src 'nonce-N0nce'"));
    assert.ok(!/https?:/.test(csp));
  });

  it("has the elements the Flow view draws into", () => {
    for (const id of ["flbar", "flstrip", "flbox", "flstep", "flsteps", "legend", "formtest", "testfields", "callbox", "formfunction", "refreshon", "refreshnote"]) assert.ok(html.includes(`id="${id}"`), id);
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

describe("the panel's refresh line", () => {
  // runs media/host.js against a page with just enough of a DOM, and returns what it does with a status
  function host() {
    const el = () => ({ checked: false, className: "", textContent: "", innerHTML: "", on: {} as Record<string, (e: unknown) => void>,
      addEventListener(type: string, f: (e: unknown) => void) { this.on[type] = f; } });
    const els: Record<string, ReturnType<typeof el>> = {}, posted: unknown[] = [];
    let receive: (event: { data: unknown }) => void = () => {};
    const flow = { draw() {}, reset() {}, goTo() {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "..", "media", "host.js"), "utf8"), {
      acquireVsCodeApi: () => ({ postMessage: (m: unknown) => posted.push(m), getState() {}, setState() {} }),
      document: { querySelector: (s: string) => els[s] ??= el(), visibilityState: "visible" },
      window: { addEventListener: (_: string, f: typeof receive) => { receive = f; } },
      RepomapForm: { create: () => ({}), mount: () => ({ draw() {} }) }, RepomapFlow: { create: () => flow, legend: () => "", util: {} }, Date, Map, Promise,
    });
    return { els, posted: () => JSON.parse(JSON.stringify(posted)), show: (status: unknown) => receive({ data: { type: "refresh", status } }) };
  }
  const states: Array<[object, boolean, RegExp]> = [
    [{ state: "off", message: "" }, false, /^$/],
    [{ state: "idle", message: "" }, true, /save a file to refresh/],
    [{ state: "waiting", message: "" }, true, /soon/],
    [{ state: "running", message: "" }, true, /^refreshing…$/],
    [{ state: "idle", message: "", at: 5 }, true, /^up to date \(/],
    [{ state: "failed", message: "Not refreshed: a.py:3", at: 5 }, true, /^Not refreshed: a\.py:3$/],
  ];
  for (const [status, on, note] of states) {
    it(`shows ${JSON.stringify(status)}`, () => {
      const h = host();
      h.show(status);
      assert.strictEqual(h.els["#refreshon"].checked, on);
      assert.match(h.els["#refreshnote"].textContent, note);
    });
  }
  it("asks for the state when it loads, and the switch asks to change the setting", () => {
    const h = host();
    h.els["#refreshon"].on.change({ target: { checked: true } });
    assert.deepStrictEqual(h.posted(), [{ type: "refreshStatus" }, { type: "refreshOnSave", on: true }]);
  });
});
