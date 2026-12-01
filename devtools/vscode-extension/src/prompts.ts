// Asking for a call's values one at a time. Kept free of the vscode API so it can be tested on its own: the editor
// hands in how one question is asked (editor.ts).
import { Callable, Question, callFromAnswers, questionsFor } from "./calls";
import type { RecordedFunction, RecordedRun } from "./cli";
import { functionAt } from "./follow";
import { firstCall } from "./values";

/** The answer to one question: its text, BACK to return to the question before, or undefined to give up. */
export const BACK = Symbol("back");
export type Ask = (question: Question, step: number, total: number) => Promise<string | typeof BACK | undefined>;

/** Asks the questions in order. Going back keeps what was answered. BACK when they go back from the first question,
 *  undefined when they give up. */
export async function askAll(questions: Question[], ask: Ask): Promise<Record<string, string> | typeof BACK | undefined> {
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
export function promptFor(q: Question): { prompt: string; placeholder: string } {
  const prompt = `${q.name}${q.hint ? `: ${q.hint}` : ""}. A Python expression.`;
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
