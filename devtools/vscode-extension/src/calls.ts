// "Run with values…": the functions in a Python file that can be called on their own, and the call to offer for
// each, which you edit before 'repomap call' traces it. Kept free of the vscode API so it can be tested on its own.

/** A function you can call: a top-level 'def', or a method of a top-level class. Nested functions are left out. */
export interface Callable {
  name: string;
  className?: string;
  line: number;  // 0-based line of the 'def'
  params: string[];  // what the caller passes: 'name', or 'name=default'; no self/cls, *args or **kwargs
}

const DEF = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/;
const CLASS = /^(\s*)class\s+(\w+)/;

/** The callable functions in a file's text, in order. */
export function callablesIn(text: string): Callable[] {
  const lines = text.split(/\r?\n/);
  const found: Callable[] = [];
  let classIndent = -1, className: string | undefined;
  let defIndent = -1;  // inside a function body: deeper code is nested
  lines.forEach((line, index) => {
    if (!line.trim() || line.trimStart().startsWith("#")) return;
    const indent = line.length - line.trimStart().length;
    if (defIndent >= 0 && indent > defIndent) return;
    defIndent = -1;
    if (className !== undefined && indent <= classIndent) className = undefined;
    const isClass = line.match(CLASS);
    if (isClass) {
      if (indent === 0) { className = isClass[2]; classIndent = 0; } else defIndent = indent;  // nested class: skip
      return;
    }
    const isDef = line.match(DEF);
    if (!isDef) return;
    defIndent = indent;
    const inClass = className !== undefined && indent > classIndent;
    if (indent > 0 && !inClass) return;
    found.push({ name: isDef[2], className: inClass ? className : undefined, line: index, params: paramsAfter(lines, index) });
  });
  return found;
}

/** The parameter names of the 'def' on lines[start], reading on until its ')' if the signature spans lines. */
function paramsAfter(lines: string[], start: number): string[] {
  let text = lines[start].slice(lines[start].indexOf("(") + 1);
  for (let k = start + 1; k < lines.length && closes(text) < 0; k++) text += " " + lines[k];
  const end = closes(text);
  const inside = text.slice(0, end < 0 ? text.length : end);
  const params: string[] = [];
  let depth = 0, piece = "";
  for (const ch of inside + ",") {
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth--;
    if (ch === "," && depth === 0) { params.push(piece.trim()); piece = ""; } else piece += ch;
  }
  // 'due=None' keeps its default, so the offered call runs as soon as the required values are filled in; after a '*'
  // a parameter can only be passed by name
  const out: string[] = [];
  let byName = false;
  for (const p of params) {
    if (!p || p === "/") continue;
    if (p.startsWith("*")) { byName = true; continue; }
    const name = p.split(/[:=]/)[0].trim(), defaultAt = topLevelEquals(p);
    if (name === "self" || name === "cls") continue;
    if (defaultAt >= 0) out.push(`${name}=${p.slice(defaultAt + 1).trim()}`);
    else out.push(byName ? `${name}=${name}` : name);
  }
  return out;
}

// the '=' that starts a parameter's default (not one inside its annotation's brackets), or -1
function topLevelEquals(param: string): number {
  let depth = 0;
  for (let k = 0; k < param.length; k++) {
    if ("([{".includes(param[k])) depth++;
    if (")]}".includes(param[k])) depth--;
    if (param[k] === "=" && depth === 0) return k;
  }
  return -1;
}

// where the signature's closing ')' is, or -1 while it is still open
function closes(text: string): number {
  let depth = 1;
  for (let k = 0; k < text.length; k++) {
    if ("([{".includes(text[k])) depth++;
    if (")]}".includes(text[k]) && --depth === 0) return k;
  }
  return -1;
}

/** The call offered to start from: 'parse_due(text, today)', 'TaskStore().add(title, due=None)' for a method, or
 *  'TaskStore()' for a constructor. The bare names stand for values you fill in. */
export function callTemplate(f: Callable): string {
  const args = f.params.join(", ");
  if (f.className && f.name === "__init__") return `${f.className}(${args})`;
  return f.className ? `${f.className}().${f.name}(${args})` : `${f.name}(${args})`;
}

/** What 'repomap call' takes: the file from the recording's folder, ':', then the expression. */
export const callSpec = (file: string, expression: string) => `${file}:${expression.trim()}`;

/** The one-line answer after a call: what came back or what was raised. */
export function callOutcome(result: { returned?: { repr: string | null; type: string }; raised?: string }): string {
  if (result.raised) return `raised ${result.raised}`;
  const value = result.returned;
  return `returned ${value ? (value.repr ?? `<${value.type}>`) : "None"}`;
}
