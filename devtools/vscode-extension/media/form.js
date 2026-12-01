// The input forms in the panel's top half. "From a test" picks a test and one of its calls, and runs it again with the
// values you change. "From a function" fills in a function's parameters and runs the call they make.
//
// RepomapForm.create(ask, changed) is what the forms hold and do, without a page: ask(type, extra) puts a question to the
// extension (src/forms.ts) and promises {data} or {error}; changed() is called when there is something new to draw.
// RepomapForm.mount(form, host) draws it into the page and listens to it.
(function () {
  "use strict";
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
  const WHOLE = "the whole test";

  function create(ask, changed) {
    const form = {tab: "test", folded: false,
      test: {test: null, calls: [], call: null, fields: [], values: {}, error: "", outcome: "", busy: false},
      fn: {list: null, picked: null, fields: [], values: {}, call: "", edited: false, problem: "", error: "", outcome: "", busy: false},
    };
    const t = form.test;
    let loading = 0;  // only the newest question's answer counts
    const f = form.fn;
    let writing = Promise.resolve(), fnLoading = 0, edits = 0;
    const initial = fields => Object.fromEntries(fields.map(field => [field.name, field.value]));

    Object.assign(form, {
      show(tab) {
        form.tab = tab;
        if (tab === "function" && !f.list) form.loadFunctions();
        changed();
      },
      fold() { form.folded = !form.folded; changed(); },

      /** A test was picked: its calls. A run you started is no test to start from, so the form stays as it is. */
      async setTest(test) {
        if (test === t.test || /^(call|run)::/.test(test || "")) return;
        const mine = ++loading;
        Object.assign(t, {test, calls: [], call: null, fields: [], values: {}, error: "", outcome: "", busy: false});
        changed();
        const got = await ask("testCalls", {test});
        if (mine !== loading) return;
        t.calls = got.data || []; t.error = got.error || "";
        changed();
      },
      /** The map moved to another test, e.g. after the cursor. The form goes along, unless a call is picked in it. */
      follow(test) { return t.call ? Promise.resolve() : form.setTest(test); },
      /** The recording changed: the same test's calls, as they are now. What was typed stays, unless the call is gone. */
      async reload() {
        if (f.list) form.loadFunctions();
        if (!t.test) return;
        const mine = loading, {test} = t, got = await ask("testCalls", {test});
        if (mine !== loading || test !== t.test || got.error) return;
        t.calls = got.data;
        if (t.call) {
          const same = t.calls.find(call => call.key === t.call.key && call.nth === t.call.nth);
          if (same) t.call = same;
          else Object.assign(t, {call: null, fields: [], values: {}, error: `${test} no longer makes this call.`});
        }
        changed();
      },
      /** Picks one of the test's calls, or none for the whole test. */
      async pickCall(key, nth) {
        const mine = ++loading;
        Object.assign(t, {call: t.calls.find(call => call.key === key && call.nth === nth) || null, fields: [], values: {}, error: "", outcome: "", busy: false});
        changed();
        if (!t.call) return;
        const got = await ask("testFields", {test: t.test, key, nth});
        if (mine !== loading) return;
        t.fields = got.data || []; t.values = initial(t.fields); t.error = got.error || "";
        changed();
      },
      /** Opens the test form on a call in a test: what the panel's "Run with values…" does. */
      async openCall(test, key, nth) {
        Object.assign(form, {tab: "test", folded: false});
        await form.setTest(test);
        await form.pickCall(key, nth);
        if (!t.call) { t.error = t.error || "That call can't be made again with other values."; changed(); }
      },
      setTestValue(name, value) { t.values[name] = value; t.outcome = ""; },
      /** The values that differ from the test's; an emptied one is the test's own again. */
      changedValues() { return t.fields.filter(field => form.differs(field)).map(field => field.name); },
      differs(field) { const value = (t.values[field.name] || "").trim(); return Boolean(value) && value !== field.value.trim(); },
      reset() { t.values = initial(t.fields); t.error = ""; t.outcome = ""; changed(); },
      async runTest() {
        if (!t.call || t.busy) return;
        const mine = loading, {test, call: {key, nth}} = t;
        Object.assign(t, {busy: true, error: "", outcome: ""});
        changed();
        const got = await ask("runTest", {test, key, nth, values: {...t.values}});
        if (mine !== loading) return;  // another call was picked meanwhile
        Object.assign(t, {busy: false, error: got.error || "", outcome: got.data ? got.data.outcome : ""});
        changed();
      },

      async loadFunctions() {
        const got = await ask("callables");
        if (got.error) f.error = got.error; else f.list = got.data;
        changed();
      },
      async pickFunction(file, name) {
        const mine = ++fnLoading;
        edits++;
        const known = (f.list || []).find(one => one.file === file && one.name === name);
        Object.assign(f, {picked: known || {file, name, label: name, note: file}, fields: [], values: {}, call: "", edited: false, problem: "", error: "", outcome: "", busy: false});
        changed();
        const got = await ask("functionFields", {file, name});
        if (mine !== fnLoading) return;
        if (got.error) f.error = got.error;
        else {
          Object.assign(f, {fields: got.data.fields, values: initial(got.data.fields), call: got.data.call, edited: got.data.edited});
          if (!f.edited) writing = form.write();
        }
        changed();
      },
      /** Opens the function form on a function: what "run with values…" over it does. */
      async openFunction(file, name) {
        Object.assign(form, {tab: "function", folded: false});
        if (!f.list) await form.loadFunctions();
        await form.pickFunction(file, name);
      },
      /** The same for a function the map shows, which the forms know by its recorded key. */
      async openFunctionOf(key) {
        const got = await ask("functionOf", {key});
        if (got.data) { await form.openFunction(got.data.file, got.data.name); return; }
        Object.assign(form, {tab: "function", folded: false});
        Object.assign(f, {picked: null, error: got.error || `${key.slice(key.indexOf(":") + 1)} can't be called on its own.`});
        changed();
      },
      setFunctionValue(name, value) { f.values[name] = value; f.outcome = ""; f.edited = false; writing = form.write(); return writing; },
      /** The call is written anew from the fields. */
      async write() {
        const mine = ++edits, {file, name} = f.picked;
        const got = await ask("callText", {file, name, values: {...f.values}});
        if (mine !== edits) return;
        f.problem = got.error || (got.data && got.data.problem) || "";
        if (got.data) f.call = got.data.call;
        changed();
      },
      setCall(text) { edits++; f.call = text; f.edited = true; f.outcome = ""; f.problem = ""; },
      async runFunction() {
        if (!f.picked || f.busy) return;
        const mine = fnLoading;
        await writing;
        if (mine !== fnLoading || f.busy) return;
        const problem = f.call.trim() ? f.problem : "Write a call to run.";
        Object.assign(f, {busy: !problem, error: problem, outcome: ""});
        changed();
        if (problem) return;
        const got = await ask("runFunction", {file: f.picked.file, name: f.picked.name, values: {...f.values}, call: f.call.trim()});
        if (mine !== fnLoading) return;
        Object.assign(f, {busy: false, error: got.error || "", outcome: got.data ? got.data.outcome : ""});
        changed();
      },
    });
    return form;
  }

  const answer = part => part.error ? `<span class="note err" role="alert">${esc(part.error)}</span>` : part.outcome ? `<span class="note" role="status">${esc(part.outcome)}</span>` : "";
  const field = (one, value, placeholder, note) => `<label class="formfield"><span class="n">${esc(one.name)}</span>` +
    `<input data-name="${esc(one.name)}" value="${esc(value)}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off"><span class="note" title="${esc(note)}">${esc(note)}</span></label>`;

  /** What a field says beside its box, and what the line by the button says. */
  const testNote = (form, one) => form.differs(one) ? `the test passed ${one.keep}` : one.hint;
  function testSummary(form) {
    const n = form.changedValues().length;
    return n ? `${n} value${n === 1 ? "" : "s"} changed. Everything else stays the test's own.` : "Nothing changed, so this makes the call as the test did.";
  }
  /** The picked call's fields, as HTML; nothing while no call is picked. */
  function testHtml(form) {
    const t = form.test;
    if (!t.call) return t.error ? answer(t) : "";
    if (form.folded) return answer(t);
    return `<div class="formfields">${t.fields.map(one => field(one, t.values[one.name], `keep ${one.keep}`, testNote(form, one))).join("")}</div>` +
      `<div class="formrun"><button class="run" data-act="runTest"${t.busy ? " disabled" : ""}>${t.busy ? "Running…" : "Run with these values"}</button>` +
      `<button data-act="reset">Reset</button><span class="note" data-note="summary">${esc(testSummary(form))}</span>${answer(t)}${t.error ? `<button data-act="instead">From a function instead</button>` : ""}</div>`;
  }
  /** The picked function's fields and the call they make. */
  function functionHtml(form) {
    const f = form.fn;
    if (!f.picked) return f.error ? answer(f) : "";
    if (form.folded) return answer(f);
    const note = one => [one.default !== undefined ? `default ${one.default}` : "", f.values[one.name] === one.value ? one.hint : ""].filter(Boolean).join(", ");
    return `<div class="formfields">${f.fields.map(one => field(one, f.values[one.name], one.default !== undefined ? one.default : "", note(one))).join("")}</div>` +
      `<div class="formrun"><button class="run" data-act="runFunction"${f.busy ? " disabled" : ""}>${f.busy ? "Running…" : "Run"}</button>` +
      `<input id="formtext" value="${esc(f.call)}" aria-label="The call to run" spellcheck="false" autocomplete="off">${answer(f)}</div>`;
  }
  const hasFields = form => Boolean(form.tab === "test" ? form.test.call : form.fn.picked);

  function mount(form, host) {
    const $ = s => document.querySelector(s), {createMenu, combo} = RepomapFlow.util;
    const tabs = [["test", $("#tabtest"), $("#formtest")], ["function", $("#tabfunction"), $("#formfunction")]];
    const callLabel = () => form.test.call ? form.test.call.label : WHOLE;
    $("#callbox").innerHTML = `<label>Call <input id="formcall" ${combo("formmenu")} value="${WHOLE}" aria-label="One of the test's calls, to run with other values"></label>`;
    $("#formfunction").innerHTML = `<div class="rgbar" id="fnbox"><label>Function <input id="formfn" ${combo("formmenu")} placeholder="pick a function" aria-label="Function to run"></label></div><div id="fnfields"></div>`;
    createMenu([$("#formtest"), $("#formfunction")], {
      id: "formmenu",
      items: id => id === "formcall" ? [{value: WHOLE, note: ""}, ...form.test.calls.map(call => ({value: call.label, note: call.note}))]
        : (form.fn.list || []).map(one => ({value: one.label, note: one.note})),
      pick: (id, value) => {
        if (id === "formcall") pickCall(value); else pickFunction(value);
      },
    });
    async function pickCall(label) {
      const call = form.test.calls.find(one => one.label === label);
      host.showCall(call ? call.row : 0);
      await form.pickCall(call && call.key, call && call.nth);
    }
    function pickFunction(label) {
      const one = (form.fn.list || []).find(one => one.label === label);
      if (one) form.pickFunction(one.file, one.name);
    }

    // rewrites a part of the page only when it changed, and keeps the box being typed in
    const last = new Map();
    function put(id, html) {
      if (last.get(id) === html) return;
      const box = $(id), on = document.activeElement, name = on && box.contains(on) && on.dataset.name;
      const which = on && box.contains(on) ? (name ? `[data-name="${name}"]` : on.id ? `#${on.id}` : on.dataset.act ? `[data-act="${on.dataset.act}"]` : "") : "";
      const at = which && on.selectionStart;
      last.set(id, html);
      box.innerHTML = html;
      const back = which && box.querySelector(which);
      if (back) { back.focus(); if (typeof at === "number" && back.setSelectionRange) back.setSelectionRange(at, at); }
    }
    function draw() {
      for (const [name, tab, part] of tabs) {
        const on = form.tab === name;
        tab.setAttribute("aria-selected", String(on)); tab.tabIndex = on ? 0 : -1; part.hidden = !on;
      }
      $("#formfold").hidden = !hasFields(form);
      $("#formfold").textContent = form.folded ? "Show values" : "Hide values";
      $("#formfold").setAttribute("aria-expanded", String(!form.folded));
      if (document.activeElement !== $("#formcall") || form.test.call) $("#formcall").value = callLabel();
      put("#testfields", testHtml(form));
      if (form.fn.picked && document.activeElement !== $("#formfn")) $("#formfn").value = form.fn.picked.label;
      put("#fnfields", functionHtml(form));
    }
    for (const [name, tab] of tabs) tab.addEventListener("click", () => form.show(name));
    $("#formtabs").addEventListener("keydown", e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const other = tabs.find(([name]) => name !== form.tab);
      e.preventDefault(); form.show(other[0]); other[1].focus();
    });
    $("#formfold").addEventListener("click", () => form.fold());
    // leaving a list without picking puts its box back
    $("#formtest").addEventListener("focusout", e => {
      if (e.target.id === "formcall") e.target.value = callLabel();
      if (e.target.id === "fltest") e.target.value = form.test.test || e.target.value;
    });
    $("#testfields").addEventListener("input", e => {
      if (!e.target.dataset.name) return;
      form.setTestValue(e.target.dataset.name, e.target.value);
      const one = form.test.fields.find(one => one.name === e.target.dataset.name);
      e.target.nextElementSibling.textContent = testNote(form, one);
      $('#testfields [data-note="summary"]').textContent = testSummary(form);
      last.delete("#testfields");
    });
    const runs = {runTest: () => form.runTest(), reset: () => form.reset(), instead: () => form.openFunctionOf(form.test.call.key), runFunction: () => form.runFunction()};
    $("#formfunction").addEventListener("focusout", e => { if (e.target.id === "formfn") e.target.value = form.fn.picked ? form.fn.picked.label : ""; });
    $("#fnfields").addEventListener("input", e => {
      if (e.target.id === "formtext") { form.setCall(e.target.value); last.delete("#fnfields"); }
      else if (e.target.dataset.name) { last.delete("#fnfields"); form.setFunctionValue(e.target.dataset.name, e.target.value); }
    });
    for (const id of ["#testfields", "#fnfields"]) {
      $(id).addEventListener("click", e => { const act = e.target.dataset && e.target.dataset.act; if (act) runs[act](); });
      $(id).addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName === "INPUT") runs[id === "#testfields" ? "runTest" : "runFunction"](); });
    }
    draw();
    return {draw};
  }

  window.RepomapForm = {create, mount, testHtml, testSummary, functionHtml};
})();
