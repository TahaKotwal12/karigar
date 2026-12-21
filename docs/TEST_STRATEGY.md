# TEST STRATEGY (all free)

## Pyramid
1. **Unit (vitest)**: every core module. No network, no editor. FakeProvider and fake ports. Target: core coverage >= 80%, safety modules >= 95%.
2. **Contract (vitest + mock HTTP server in Node)**: the same suite runs against every provider adapter with recorded SSE fixtures (test/fixtures/providers/<adapter>/*.sse).
3. **Scenario tests**: agent loop and pipeline driven by scripted FakeProvider scenarios: first-try pass, fix on retry, reviewer rejects, budget stop, loop detection,
   tamper attempt, test command missing, abort mid-stream, resume after crash.
4. **Integration (@vscode/test-electron)**: activates the extension, opens the view, runs a command, applies an approved edit through the host adapters. CI runs it under xvfb. Run it with `npm run test:integration` (`test/integration/`, `scripts/integration.mjs`): the first run downloads the oldest VS Code we support (about 200 MB) into `.vscode-test/`. It needs Node 22 or newer. The model is the scripted demo one. VS Code itself may still contact its own services; our extension does not.
5. **Webview tests (vitest + jsdom + Testing Library)**: components render all states; protocol messages round trip.
6. **Bench (manual, real models)**: `npm run bench -- --provider X --model Y` runs bench/tasks/*.json in temp workspaces and prints pass rate, retries, tokens, time.
   Never runs in CI (costs money or needs local models). Results recorded in docs/BENCH_RESULTS.md.
- **Performance budgets** (not a test layer): `npm run perf` checks the start-up, screen-size and memory budgets (`scripts/perf.mjs`, `test/perf/`; results in `docs/LIMITATIONS.md`).

## Rules
- Tests never call real LLMs or real third-party URLs.
- The bench tests run small Python tasks, so `npm test` needs Python 3 on the `PATH`.
- Every bug fix starts with a failing test.
- Property or table-driven tests for: edit applier, XML parser, SSE parser, command policy, path confinement, redaction.
- Fuzz tests (`test/unit/fuzz/`) use a hand-written seeded generator with a fixed number of rounds. To hunt wider, temporarily change `SEED` in `prng.ts`; if a seed finds a bug, write a regression test with that exact input first, then fix.
- Snapshot tests only for stable text (reports), reviewed by humans.
- Flaky test = bug. Fix or delete within the task, never skip silently.

## Bench design (bench/)
Task file: `{ id, title, language, files: {path: content}, prompt, testCommand, hiddenTests?: {path: content}, maxMinutes }`.
Starter set of 10 tasks across TypeScript, Python, Go-free (keep to TS and Python): fix an off-by-one, add a function with tests, refactor duplicate code,
implement a small CLI, fix a failing test, add input validation, rename a symbol across files, write a parser, handle an edge-case spec, add a feature to an existing module.
Score: hidden tests pass (primary), retries used, tokens, wall time, edit-tool error rate, tamper warnings (must be 0).
Report table is generated to docs/BENCH_RESULTS.md. Use it to tune prompts (reference/prompts) and compare models and modes (Act vs Pipeline).

## CI (GitHub Actions, free for public repos)
Jobs: lint, typecheck, unit+contract tests and build on Node 22 and 24; integration under xvfb, performance budgets and a `.vsix` artifact on ubuntu-latest; `npm audit`. A tag `v*` runs the release workflow ([RELEASE_GUIDE.md](RELEASE_GUIDE.md)).
