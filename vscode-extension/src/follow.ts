// Following the cursor: which recorded function the cursor is in, and where a function or a test lives, so the
// panel and the editor can lead each other. Kept free of the vscode API so it can be tested on its own.
import * as path from "path";
import type { RecordedFunction } from "./cli";

/** The path of a file inside the recording's folder, with '/' separators, or undefined when it is outside. */
export function relativePath(root: string, file: string): string | undefined {
  const rel = path.relative(root, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  return rel.split(path.sep).join("/");
}

/** The innermost recorded function whose lines hold the cursor (lines count from 1, as in the recording). A method
 *  wins over its class's other code, and a nested function over the one around it. */
export function functionAt(functions: RecordedFunction[], file: string, line: number): RecordedFunction | undefined {
  let best: RecordedFunction | undefined;
  for (const f of functions) {
    if (f.path !== file || line < f.start || line > f.end) continue;
    if (!best || f.end - f.start < best.end - best.start) best = f;
  }
  return best;
}

/** A definition's lines in a file, counting from 0: its decorators, its 'def', and the line after its last one. */
export interface Definition { start: number; def: number; end: number }

/** Where 'qualname' ('parse', 'TaskStore.add', 'outer.<locals>.inner') is defined in a file's text. When the name is
 *  defined more than once (a property's getter and setter), the one nearest to the line 'near' wins. */
export function findDefinition(text: string, qualname: string, near = 0): Definition | undefined {
  const lines = text.split(/\r?\n/), starts = statementStarts(lines);
  const indentOf = (k: number) => lines[k].length - lines[k].trimStart().length;
  const blank = (k: number) => !lines[k].trim() || lines[k].trimStart().startsWith("#");
  const wanted = qualname.split(".").filter(part => part !== "<locals>").join(".");
  const around: Array<{ indent: number; name: string }> = [];
  const found: Definition[] = [];
  let decorators = -1;
  for (let k = 0; k < lines.length; k++) {
    if (!starts[k] || blank(k)) continue;
    const indent = indentOf(k);
    while (around.length && around[around.length - 1].indent >= indent) around.pop();
    const match = lines[k].match(/^\s*(?:async\s+def|def|class)\s+(\w+)/);
    if (!match) {
      if (!lines[k].trimStart().startsWith("@")) decorators = -1;
      else if (decorators < 0) decorators = k;
      continue;
    }
    around.push({ indent, name: match[1] });
    if (around.map(a => a.name).join(".") === wanted) {
      let end = k + 1;
      for (let j = k + 1; j < lines.length; j++) {
        if (starts[j] && !blank(j) && indentOf(j) <= indent) break;
        // a comment or blank line counts only if more of the body follows; a continued line always does
        if (lines[j].trim() && (!starts[j] || !blank(j))) end = j + 1;
      }
      found.push({ start: decorators < 0 ? k : decorators, def: k, end });
    }
    decorators = -1;
  }
  const distance = (d: Definition) => Math.abs(d.start - near);
  return found.sort((a, b) => distance(a) - distance(b))[0];
}

// for each line, whether a statement can start there: not inside brackets or a triple-quoted string
function statementStarts(lines: string[]): boolean[] {
  let depth = 0, quote = "";
  return lines.map(line => {
    const starts = depth === 0 && !quote;
    for (let k = 0; k < line.length; k++) {
      if (quote) {
        if (line[k] === "\\") k++;
        else if (line.startsWith(quote, k)) { k += quote.length - 1; quote = ""; }
      } else if (line[k] === "#") break;
      else if (line[k] === '"' || line[k] === "'") {
        quote = line.startsWith(line[k].repeat(3), k) ? line[k].repeat(3) : line[k];
        k += quote.length - 1;
      } else if ("([{".includes(line[k])) depth++;
      else if (")]}".includes(line[k])) depth = Math.max(0, depth - 1);
    }
    if (quote.length === 1 && !line.endsWith("\\")) quote = "";  // an ordinary string ends with its line
    return starts;
  });
}

/** Which file and name to look for, for a box in the panel: a function's key ('taskboard/store.py:TaskStore.add') or
 *  "test" for the test itself. Functions no test calls are not in the recording's list, so their folder is taken from
 *  one that is. 'near' is the recorded line. Undefined for module-level code and runs you started. */
export function codeLocation(key: string, test: string | null, functions: RecordedFunction[]):
    { file: string; qualname: string; near: number } | undefined {
  if (key === "test") {
    if (!test || /^(call|run)::/.test(test)) return undefined;
    const [file, ...names] = test.split("::");
    return { file, qualname: names.join(".").replace(/\[.*$/, ""), near: 0 };
  }
  const colon = key.indexOf(":"), file = key.slice(0, colon), qualname = key.slice(colon + 1);
  if (qualname.startsWith("<module")) return undefined;
  const recorded = functions.find(f => f.key === key);
  if (recorded) return { file: recorded.path, qualname, near: recorded.start - 1 };
  const known = functions.find(f => f.path.endsWith(f.key.slice(0, f.key.indexOf(":"))));
  const folder = known ? known.path.slice(0, known.path.length - known.key.indexOf(":")) : "";
  return { file: folder + file, qualname, near: 0 };
}
