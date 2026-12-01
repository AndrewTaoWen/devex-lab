// Asking for a call's values one at a time. Kept free of the vscode API so it can be tested on its own: the editor
// hands in how one question is asked (editor.ts).
import { Callable, Question, callFromAnswers, changedAnswers, questionsFor, valueAsCode } from "./calls";
import type { RecordedFunction, RecordedRun } from "./cli";
import { functionAt } from "./follow";
import { firstCall, showValue } from "./values";

/** The answer to one question: its text, BACK to return to the question before, or undefined to give up. */
export const BACK = Symbol("back");
/** A question whose empty answer keeps the test's own value, shown as 'keep'. */
export type Kept = Question & { keep?: string };
export type Ask = (question: Kept, step: number, total: number) => Promise<string | typeof BACK | undefined>;

/** Asks the questions in order. Going back keeps what was answered. BACK when they go back from the first question,
 *  undefined when they give up. */
export async function askAll(questions: Kept[], ask: Ask): Promise<Record<string, string> | typeof BACK | undefined> {
  const answers: Record<string, string> = {};
  for (let k = 0; k < questions.length;) {
    const question = questions[k];
    const answer = await ask({ ...question, value: answers[question.name] ?? question.value }, k + 1, questions.length);
    if (answer === undefined) return undefined;
    if (answer === BACK) {
      if (k === 0) return BACK;
      k--;
    } else {
      answers[question.name] = answer;
      k++;
    }
  }
  return answers;
}

/** What the box for one question says: the parameter, and what leaving it empty does. */
export function promptFor(q: Kept): { prompt: string; placeholder: string } {
  const prompt = `${q.name}${q.hint ? `: ${q.hint}` : ""}. A Python expression.`;
  if (q.keep !== undefined) return { prompt, placeholder: `empty to keep the test's own, ${q.keep}` };
  return { prompt, placeholder: q.default !== undefined ? `empty for its default, ${q.default}` : "" };
}

export const nameOf = (f: Callable) => `${f.className ? f.className + "." : ""}${f.name}`;

/** The recorded function a callable in a file is, if a test ran it. Its lines may start at a decorator. */
export function recordedAs(functions: RecordedFunction[], file: string, f: Callable): RecordedFunction | undefined {
  const found = functionAt(functions, file, f.line + 1);
  return found?.key.endsWith(`:${nameOf(f)}`) ? found : undefined;
}

/** The recorded values of a function's first call, in the shortest test that calls it. */
export async function recordedValues(functions: RecordedFunction[], file: string, f: Callable,
                                     read: (test: string) => Promise<RecordedRun> | undefined) {
  const found = recordedAs(functions, file, f);
  const run = found?.tests.length ? await read(found.tests[0])?.catch(() => undefined) : undefined;
  const args = run && found && firstCall(run, found.key)?.row.args;
  return { args: args || {}, reprLen: run?.repr_len };
}

/** Asks for each parameter of a function, and returns the call and the answers. Answers given last time come before
 *  recorded values. */
export async function askForCall(f: Callable, recorded: { args: NonNullable<RecordedRun["rows"][number]["args"]>; reprLen?: number },
                                 last: Record<string, string>, ask: Ask) {
  const questions = questionsFor(f, recorded.args, recorded.reprLen)
    .map(q => last[q.name] === undefined ? q : { ...q, value: last[q.name], hint: "your last value" });
  const answers = await askAll(questions, ask);
  return answers === undefined || answers === BACK ? answers : { answers, expression: callFromAnswers(f, answers) };
}

type Row = RecordedRun["rows"][number];
const clip = (text: string, most: number) => text.length > most ? `${text.slice(0, most - 1)}…` : text;
const argsOf = (row: Row) => Object.entries(row.args || {}).filter(([name]) => !["self", "cls", ".0"].includes(name));

/** The calls of a function in a test, to pick one from: its values, and what came back. */
export function callsOf(run: RecordedRun, key: string): Array<{ nth: number; label: string; description: string; row: Row }> {
  return run.rows.filter(row => row.function === key).map((row, k) => ({
    nth: k + 1, row,
    label: `${k + 1}. (${argsOf(row).map(([name, value]) => `${name}=${clip(showValue(value), 40)}`).join(", ")})`,
    description: clip(row.raised ? `raised ${row.raised}` : `returned ${showValue(row.ret)}`, 60),
  }));
}

/** What to ask for, to make a recorded call again with other values: each argument, holding its recorded value when that
 *  can be typed. An empty answer keeps the test's own value. */
export function questionsFrom(row: Row, reprLen?: number): Kept[] {
  return argsOf(row).map(([name, value]) => {
    const code = valueAsCode(value, reprLen);
    return { name, value: code ?? "", default: "", keep: clip(showValue(value), 60) || "its value",
      hint: code === undefined ? "the test's own value can't be typed, but can be kept" : "the test's value" };
  });
}

/** Asks for a recorded call's values, and returns the changed ones as 'repomap call --set' takes them. */
export async function askForChanges(row: Row, reprLen: number | undefined, ask: Ask): Promise<string[] | typeof BACK | undefined> {
  const questions = questionsFrom(row, reprLen), answers = await askAll(questions, ask);
  return answers === undefined || answers === BACK ? answers : changedAnswers(questions, answers);
}
