# repomap for VS Code

**Status: first version.** The Flow panel, following the cursor, lenses, hover values and "run with values…" work. Not yet: the impact
view for the current diff, "run affected tests", and a Marketplace release (install the `.vsix` for now).

A **Flow** panel next to the terminal follows one test's calls as boxes and arrows, with the values that went in and
came back, in your editor's own theme. It is the same view as `repomap serve`'s Flow page (both load
`devtools/cli/src/repomap/static/flow.js`).

## Panel and editor lead each other

- **Follow the cursor.** Put the cursor in a function and the panel jumps to its first call, in the test shown or,
  if that test never calls it, in the shortest recorded test that does. Turn it off with **repomap.followCursor**.
- **Open the code.** Double-click a box to open that function at its first line ("the test" box opens the test). Or
  right-click a box or a line in the call list (Shift+F10 from the keyboard) to go to its code, open it to the side, or
  preview it in the panel. The preview shows the file as it is now, unsaved edits included.
- **Lenses.** Above each function a recorded test calls: "3 tests run this" (pick one to follow) and "show flow"
  (its first call in the shortest of them). Turn them off with **repomap.codeLens**.
- **Run with values.** "run with values…" over every function (tested or not) asks how to give the values. **Repomap: Run a
  function with values…** in the command palette does the same for the function the cursor is in, and
  right-clicking a box or a line in the panel starts from that very call.
  - *Start from a test*: pick a test and one of its calls, then keep or change each value. The test runs again up to
    that call, so what you keep (a store, an open client, `self`) is the test's own object. Functions that use `super()`
    or an enclosing function's variables, generators and async functions can't be called this way; repomap says so and
    offers the next option.
  - *Fill in its parameters*: one at a time, with the default and a recorded value where it can be typed. A method also
    asks what to call it on. What you answered is offered next time.
  - *Type the whole call*, starting from its parameter names (`TaskStore().add(title, due=None)`) or the last one you ran.

  The arrow in the box's title goes back, Escape runs nothing. repomap traces the call with `repomap call` and the panel
  opens on it as "your call", with every value along the way. Runs never count as tests.
- **Hover values.** Hover a function's `def` line to see the values its first recorded call took and what came
  back (or what it raised), with a link that shows that call in the panel.

## Refresh on save

Switch on **Refresh on save** in the panel (or **repomap.refreshOnSave**) to keep the recording current. A second after
your last save, autosave included, it runs `repomap refresh` and `repomap graph update`: only the tests that run the
files you changed, or the whole suite when repomap says a full re-trace is due. The panel says whether it is refreshing,
up to date, or what went wrong. Code that can't run leaves the recording as it was. It runs your tests without asking,
so it is off until you switch it on, and the switch is kept in the project's `.vscode/settings.json`.

## How it gets its data

Nothing stays running. Each question is one short run of the repomap CLI against the recording in `.repomap/`:

- `repomap flow tests --json` for the test picker,
- `repomap flow run TEST --json` for one test's calls and values,
- `repomap flow functions --json` for the Function box,
- `repomap call FILE:EXPRESSION --json` for "run with values…", or `repomap call --from TEST` when it starts from a test.

When `.repomap/graph.db` or `.repomap/runs.json` changes (after `repomap record`, `repomap graph update` or a
`repomap call` in a terminal), the panel reloads.

## Try it

1. Record a project once: `repomap record`, then `repomap graph update` (see `devtools/cli/README.md`).
2. Build and install the extension:
   ```
   cd devtools/vscode-extension
   npm install
   npm run package          # makes repomap-0.1.0.vsix
   code --install-extension repomap-0.1.0.vsix
   ```
   Or open this folder in VS Code and press F5 to start a window with the extension loaded.
   Needs VS Code 1.94 or newer.
3. Open the recorded project, then **Repomap: Show flow** from the command palette (or the Repomap tab in the panel).

If repomap isn't on your `PATH`, set **repomap.command**, e.g. `python -m repomap` or
`/path/to/.venv/bin/repomap`.

## Develop

`npm test` copies the shared Flow files into `media/`, compiles, and runs the unit tests (the CLI runner and the
panel page). `media/flow.js`, `media/flow.css` and `media/d3.min.js` are copies: edit them in
`devtools/cli/src/repomap/static/`.

## Without tests

`repomap call` and `repomap trace` work in code no test reaches, and in a repo with no tests at all. The extension
itself starts only in a folder with a recording (`.repomap/graph.db`), so run `repomap record` and
`repomap graph update` there once; after that, "run with values…" works on every function, tested or not.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `repomap.command` | `repomap` | How to run the CLI, e.g. `python -m repomap` or a virtualenv's `repomap`. |
| `repomap.followCursor` | on | The panel jumps to the function under the cursor. |
| `repomap.refreshOnSave` | off | After a save, re-trace the tests that run the changed files. Runs your tests without asking. |
| `repomap.codeLens` | on | "N tests run this · show flow" over each recorded function, "run with values…" over every function. |

## Privacy

The panel and hovers show values your tests passed around, which can include secrets from fixtures. They stay on your
machine: the extension only reads `.repomap/` and loads nothing from the network (the panel's content security policy
blocks it).
