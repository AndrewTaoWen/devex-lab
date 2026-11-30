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

/** Where a test is: its file from the recording's folder, and the name to look for ('test_x' in 'a.py::test_x',
 *  'test_x' in 'a.py::TestThing::test_x', without any '[param]' part). */
export function testLocation(test: string): { file: string; name: string } {
  const [file, ...rest] = test.split("::");
  const name = (rest[rest.length - 1] || "").replace(/\[.*$/, "");
  return { file, name };
}

/** The 0-based line that defines 'name' in a file's text, or 0 when it can't be found. */
export function definitionLine(text: string, name: string): number {
  const lines = text.split(/\r?\n/);
  const pattern = new RegExp(`^\\s*(async\\s+)?def\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\(`);
  const found = lines.findIndex(line => pattern.test(line));
  return found < 0 ? 0 : found;
}
