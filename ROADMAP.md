# Roadmap

Two directions, one shared core. Items are in priority order within each horizon. "Done" points at the write-up.

## Done so far

| Direction | What | Where |
|---|---|---|
| Reward bench | Pilot on tinydb and click: future tests work as a reward | [01-pilot](https://github.com/AndrewTaoWen/futurebench/blob/main/experiments/01-pilot/README.md) |
| Reward bench | 8 repos x 3 blind runs, bug vs feature labels, sandboxed reruns | [02-scale-up](https://github.com/AndrewTaoWen/futurebench/blob/main/experiments/02-scale-up/README.md) |
| Reward bench | Miss analysis and precision of agent fixes | [03-analysis](https://github.com/AndrewTaoWen/futurebench/blob/main/experiments/03-analysis/README.md) |
| Reward bench | Prompt A/B on 4 held-out repos | [04-ab-test](https://github.com/AndrewTaoWen/futurebench/blob/main/experiments/04-ab-test/README.md) |
| Reward bench | Replay of upstream history onto agent patches | [05-replay](https://github.com/AndrewTaoWen/futurebench/blob/main/experiments/05-replay/README.md) |
| Reward bench | futurebench: prepare/score benchmark with Docker sandboxes, validated on 48 old patches | [futurebench](https://github.com/AndrewTaoWen/futurebench/blob/main/futurebench/README.md) |
| Dev tools | repomap CLI: record, impact, refresh, status, serve (map + graph view) | [cli](devtools/cli/README.md) |
| Dev tools | Accuracy on werkzeug history (85/85) and 200 injected faults (171/171) | [cli](devtools/cli/README.md) |
| Dev tools | v0.1 package (`repomap`, `repomap-mcp`), `--json` everywhere, MCP server, Claude Code plugin with the skill | [ai-skill](devtools/ai-skill/README.md), [mcp-server](devtools/mcp-server/README.md) |
| Dev tools | Code graph: traced calls as truth with source-read fallback, recompute rules, `impact --graph` (ranked tests, downstream code, public API, untested code), per-test call order and values, graphbench | [cli](devtools/cli/README.md#the-code-graph-on-werkzeug) |

## Next (weeks)

1. **Reward benchmark.** Built as [futurebench](https://github.com/AndrewTaoWen/futurebench/blob/main/futurebench/README.md): `prepare(task)` → sandboxed run, `score(attempt)` → reward and parts. Reward = future bug units fixed + verified snapshot-failing regression tests − regressions − upstream replay collisions. Docker per run with no network, and future tests only in a separate score image. 12 tasks (8 train, 4 eval). Re-scoring all 48 old patches reproduces the old harness's results. Next: a reference agent loop, calibrating the collision weight, and more tasks once screen.py handles the setup failures.
2. ~~**repomap inside the hardening agent.**~~ Done as a ceiling check, stopped before agents ran: repomap's value gaps and never-run lines barely point at the real future bugs ([06-gaps-ab](https://github.com/AndrewTaoWen/futurebench/blob/main/experiments/06-gaps-ab/README.md)). repomap stays a change-impact tool, not a bug finder.
3. **Publish the package.** v0.1 of the AI skill, MCP server and package is built (see Done). Left: publish `repomap` to PyPI, add a `pytest --repomap` entry point, a versioned JSON schema for `.repomap/memory.json` and the `--json` output, and use the MCP server as the reward benchmark's tool interface. ([cli](devtools/cli/README.md), [mcp-server](devtools/mcp-server/README.md))

## Then (1 to 2 months)

4. **GitHub Action.** On each PR: refresh the map from a cached base, run only selected tests, and post the impact graph as a comment. Fall back to the full suite when the map is stale. ([github-action](devtools/github-action/README.md))
5. **VS Code extension.** First version built (2026-11-30): a Flow panel next to the terminal that follows the cursor, "N tests run this · show flow" lenses, and hover values, all in the editor's theme. It runs the CLI on demand (`repomap flow ... --json`); nothing stays running. Runs you start yourself (2026-11-30): `repomap call MODULE:EXPR`, a "run with values…" lens over every function, and `repomap trace -- CMD` for whole Python commands, kept apart from the tests. Still to do: the impact view for the current diff, "run affected tests", gutter marks per line, and publishing to the Marketplace. ([vscode-extension](devtools/vscode-extension/README.md))
6. **More data for the benchmark.** More runs per repo for variance, the screened repos not yet run (boltons, dateutil, humanize, packaging and others in `02-scale-up/screen/`), larger repos (click-sized) with feature tests filtered to APIs that existed at the snapshot.
7. **Data-flow arrows.** On werkzeug only 5% of the functions a fault really changes are its callers, the direction impact walks today. Most effects travel through values that are stored and read later in the same test. Build "result of A was later passed to B" arrows from the per-test call order and values, add them to the graph, and score with graphbench. ([cli](devtools/cli/README.md#the-code-graph-on-werkzeug))
8. **Per-commit change graphs.** Record the graph view for every commit in a repo's history. That gives a timeline of how change impact spreads, and it is training data in its own right: predict the graph from the diff.

## Later (bigger bets)

9. **Other languages.** A JS/TS tracer (V8 coverage + call edges) and Go, so both the benchmark and the tools leave Python. Picks repos where the model's cutoff leaves months of history.
10. **Public benchmark.** Publish mutbench faults and real-history impact for all pilot repos so any test-impact tool (or model) can be scored on them.
11. **Ecosystem ideas worth a stub when someone picks them up:**
    - **Future-proof review bot.** Run the improved hardening prompt against a PR's changed functions, with repomap's gaps, and comment the likely latent bugs. The benchmark's hardening agent as a reviewer.
    - **Test-pollution detector.** mutbench's last misses were order-dependent tests. repomap already sees shared state, so it can flag tests that pass only after others.
    - **Agent memory service.** Serve value summaries and call edges as long-lived memory for coding agents across sessions, refreshed incrementally.
    - **Dead and untested code report.** Functions no test reaches, ranked by how many callers they have.

## Open questions

- Does a reward that credits unreported fixes (56% of agent fixes are real but unfixed upstream) need a human or model reviewer in the loop, or is "fails on snapshot, passes after" enough?
- How stale can a map get before the Action should re-record in full? The werkzeug snapshot map kept 89% recall across 54 commits.
