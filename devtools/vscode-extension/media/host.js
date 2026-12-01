// The Flow panel's side of the conversation: it draws with the shared flow.js and asks the extension for data.
// Each question is a message with an id; the extension answers it with {id, data} or {id, error}.
(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const $ = s => document.querySelector(s);
  const state = {tests: null, test: null, run: null};
  const waiting = new Map();
  let nextId = 1, functions = [], loading = false, problem = "";

  function ask(type, extra) {
    return new Promise(resolve => {
      const id = nextId++;
      waiting.set(id, resolve);
      vscode.postMessage({id, type, ...extra});
    });
  }

  // label each function by its short name, or "module: name" when two share one, as the browser page does
  function labelFunctions(rows) {
    const short = key => key.slice(key.indexOf(":") + 1);
    const module = key => key.split(":")[0].replace(/(\/__init__)?\.py$/, "").replaceAll("/", ".");
    const counts = new Map();
    for (const f of rows) counts.set(short(f.key), (counts.get(short(f.key)) || 0) + 1);
    return rows.map(f => [counts.get(short(f.key)) > 1 ? `${module(f.key)}: ${short(f.key)}` : short(f.key), {key: f.key, tests: f.tests}])
      .sort((a, b) => a[0] < b[0] ? -1 : 1);
  }

  function showProblem(message) {
    problem = message;
    $("#flstrip").innerHTML = `<span class="note err"></span>`;
    $("#flstrip .err").textContent = message;
  }

  async function loadTests() {
    if (loading) return;
    loading = true;
    const [tests, fns] = await Promise.all([ask("tests"), ask("functions")]);
    loading = false;
    if (tests.error || fns.error) { state.tests = null; showProblem(tests.error || fns.error); return; }
    problem = "";
    const run = ([name]) => /^(call|run)::/.test(name);
    state.tests = [...tests.data.filter(t => !run(t)), ...tests.data.filter(run)];  // runs you started come last
    functions = labelFunctions(fns.data);
    const saved = vscode.getState();
    const known = saved && state.tests.some(([name]) => name === saved.test);
    if (known) await loadRun(saved.test, true);
    else if (state.tests.length) {  // start with a test that runs a fair amount of code but stays readable
      const fits = state.tests.filter(([, steps]) => steps <= 40), pool = fits.length ? fits : state.tests;
      await loadRun([...pool].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0], true);
    }
    render();
  }

  async function loadRun(test, quiet) {
    state.test = test; state.run = null; problem = ""; flow.reset();
    vscode.setState({test});
    form.follow(test);
    const answer = await ask("run", {test});
    if (answer.error) { showProblem(answer.error); return; }
    state.run = answer.data;
    if (!quiet) render();
  }

  function render() {
    if (problem) return;
    flow.draw();
    $("#legend").innerHTML = RepomapFlow.legend();
  }

  // the top half: which call to run, with which values
  const form = RepomapForm.create(ask, () => { if (top) top.draw(); });
  let top = null;
  async function showCall(row) {
    if (state.test !== form.test.test) await loadRun(form.test.test);
    if (!state.run) return;
    const steps = RepomapFlow.flowSteps(state.run), step = steps.findLastIndex(st => st.row <= row);
    if (step >= 0) flow.goTo(step);
  }

  const flow = RepomapFlow.create({bar: $("#flbar"), strip: $("#flstrip"), box: $("#flbox"), step: $("#flstep"), steps: $("#flsteps")}, {
    state, loadTests, loadRun,
    rerender: render,
    active: () => document.visibilityState === "visible",
    functions: () => functions,
    source: async key => { const answer = await ask("source", {key, test: state.test}); return answer.error ? {error: answer.error} : answer.data; },
    pickTest: test => { form.setTest(test); return loadRun(test); },
    testShown: () => form.test.test,
    open: (key, side) => vscode.postMessage({type: "open", key, test: state.test, side: Boolean(side)}),
    // which of the function's calls that is, as 'repomap call --nth' counts them; a run you started is not a test to
    // start from
    run: (key, row) => {
      const nth = state.run.rows.slice(0, row + 1).filter(r => r.function === key).length || 1;
      if (/^(call|run)::/.test(state.test)) form.openFunctionOf(key); else form.openCall(state.test, key, nth);
    },
  });

  // the editor's cursor moved into a function: show its first call here, switching to the shortest test that calls
  // it when the test shown doesn't
  // a lens or hover link names the test to show (switchTest)
  async function goTo(key, tests, switchTest) {
    if (!state.tests) { await loadTests(); }
    if (!state.run) return;
    if (switchTest && tests && tests.length && state.test !== tests[0]) { await loadRun(tests[0]); flow.goTo(key); return; }
    if (flow.current === key) return;
    const unitOf = RepomapFlow.util.unitOf;
    if (!state.run.rows.some(row => unitOf(row.function) === key)) {
      if (!tests || !tests.length) return;
      await loadRun(tests[0]);
    }
    flow.goTo(key);
  }

  // whether saving refreshes the recording, and how the last refresh went
  function showRefresh({state, message, at}) {
    $("#refreshon").checked = state !== "off";
    $("#refreshnote").className = state;
    $("#refreshnote").textContent = {off: "", waiting: "saved, refreshing soon…", running: "refreshing…", failed: message,
      idle: at ? `up to date (${new Date(at).toLocaleTimeString()})` : "on; save a file to refresh"}[state];
  }
  $("#refreshon").addEventListener("change", event => vscode.postMessage({type: "refreshOnSave", on: event.target.checked}));
  vscode.postMessage({type: "refreshStatus"});

  window.addEventListener("message", event => {
    const message = event.data;
    if (message.type === "refresh") { showRefresh(message.status); return; }
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); return; }
    if (message.type === "openFunction") { form.openFunction(message.file, message.name); return; }
    if (message.type === "goTo") { goTo(message.key, message.tests, message.switchTest); return; }
    if (message.type === "reload") {
      if (message.test) vscode.setState({test: message.test});  // a run you just started: show it once the list is back
      state.tests = null; state.run = null; problem = ""; flow.reset(); render();
      form.reload();
    }
  });

  top = RepomapForm.mount(form, {showCall});
  render();
})();
