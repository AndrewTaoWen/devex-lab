import * as assert from "assert";
import { Exec, runFlow, splitCommand } from "../src/cli";

// a fake execFile that records what was run and answers with the given output
function fakeExec(answer: { error?: Error & { code?: string }; stdout?: string; stderr?: string }, seen: string[][]): Exec {
  return (file, args, _options, done) => {
    seen.push([file, ...args]);
    done(answer.error || null, answer.stdout || "", answer.stderr || "");
  };
}

describe("splitCommand", () => {
  it("splits a command with arguments into a program and its first arguments", () => {
    assert.deepStrictEqual(splitCommand("python -m repomap"), ["python", "-m", "repomap"]);
  });
  it("keeps a quoted path with spaces together", () => {
    assert.deepStrictEqual(splitCommand('"/Users/me/my env/bin/repomap"'), ["/Users/me/my env/bin/repomap"]);
  });
  it("falls back to 'repomap' when the setting is empty", () => {
    assert.deepStrictEqual(splitCommand("  "), ["repomap"]);
  });
});

describe("runFlow", () => {
  it("runs 'repomap flow run TEST --json' in the recording's folder and returns the parsed run", async () => {
    const seen: string[][] = [];
    const run = await runFlow<{ steps: number }>("python -m repomap", "/repo", "run", "tests/test_app.py::test_add",
      fakeExec({ stdout: '{"steps": 34}' }, seen));
    assert.deepStrictEqual(seen, [["python", "-m", "repomap", "flow", "run", "tests/test_app.py::test_add", "--json"]]);
    assert.strictEqual(run.steps, 34);
  });
  it("says how to install or point at repomap when the program isn't found", async () => {
    const missing = Object.assign(new Error("spawn repomap ENOENT"), { code: "ENOENT" });
    await assert.rejects(runFlow("repomap", "/repo", "tests", undefined, fakeExec({ error: missing }, [])),
      /Couldn't find 'repomap'.*repomap\.command/);
  });
  it("passes on the CLI's own message when it fails, e.g. no recording yet", async () => {
    const failed = new Error("exit 1");
    await assert.rejects(runFlow("repomap", "/repo", "tests", undefined,
      fakeExec({ error: failed, stderr: "No code graph yet. Run 'repomap record', then 'repomap graph update'.\n" }, [])),
      /No code graph yet/);
  });
  it("explains output that isn't JSON instead of throwing a parse error", async () => {
    await assert.rejects(runFlow("repomap", "/repo", "tests", undefined, fakeExec({ stdout: "Traceback ..." }, [])),
      /isn't JSON: Traceback/);
  });
});
