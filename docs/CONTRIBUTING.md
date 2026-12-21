# Contributing to Karigar

Thank you for helping. Read [ARCHITECTURE.md](ARCHITECTURE.md) first: it is the map.

Security problems: do **not** open a public issue, follow [SECURITY.md](../SECURITY.md).

## Setup

You need git, [Node.js](https://nodejs.org) 22.22.2 or newer (the test tools ask for it), Python 3 on your `PATH` (some tests run small Python tasks) and VS Code 1.146.0 or newer.

```
npm ci
npm run build
```

Press **F5** in VS Code ("Run Karigar Extension") to open a second window with your build. There, turn on `karigar.demoMode` to try it with no key. In that window only, the command "Demo pipeline" also plays a whole scripted pipeline run.

To try the real provider code with no account, run `node scripts/mock-provider.mjs` and add a Custom provider with address `http://127.0.0.1:8787/v1`, key `test-key`, model `mock-model`.

## Checks

| Command | What it checks |
|---|---|
| `npm run lint` | ESLint and Prettier |
| `npm run typecheck` | TypeScript strict mode |
| `npm test` | Unit, contract and webview tests. `npm test -- readFile` runs matching files only |
| `npm run test:integration` | The extension inside a real VS Code (downloads about 200 MB the first time) |
| `npm run perf` | Size, start-up and memory budgets |
| `npm run package` | Builds the `.vsix` |
| `npm run scan:secrets` | Looks for keys in the git history |
| `npm run bench -- --fake` | The coding benchmark with a scripted model ([bench/README.md](../bench/README.md)) |

The first three must be green before a change is accepted.

## Rules

- **Tests first.** Every bug fix starts with a failing test. Names read `describe('<module>') it('does X when Y')`.
- **Tests never call a real AI or any outside website.** Use `FakeProvider`, the fake ports in `test/fakes`, and the local mock server.
- TypeScript strict; no `any`. `src/core/**` must not import `vscode`.
- Providers use `fetch`. No vendor SDKs. Keys only in SecretStorage, never in logs, tests or fixtures.
- No telemetry, and no network calls except to the configured provider.
- A new dependency needs agreement first and a permissive license (MIT, Apache-2.0, BSD, ISC).
- Write your own code; do not copy from other agent projects.
- Errors are typed (`src/core/errors.ts`) with a plain-words `userMessage`.
- A new or reworded sentence shown to users must be added to [ERRORS.md](ERRORS.md) (errors) or `test/unit/docs/notErrors.json` (other text), or a test fails.
- Keep these pages true. Tests check the commands, settings, links and file names they mention.

## How to add a provider

**A service that speaks the OpenAI format** needs only a preset:

1. Add an entry to `src/core/providers/presets.ts`: id, label, address, example models, documentation link, and a note. Take them from the service's own documentation. No prices.
2. Update the list in `test/unit/providers/presets.test.ts`. If it takes a key, add a made-up key of its shape to `test/unit/safety/redactProviders.test.ts` so keys are hidden in logs.
3. Add its section to [PROVIDER_SETUP.md](guides/PROVIDER_SETUP.md) (free ones first) and its row to the README table.

**A new API format** needs an adapter:

1. Write it in `src/core/providers/`, implementing `LLMProvider` (`types.ts`). Reuse `http.ts`, `sse.ts` and `retry.ts`. Turn failures into the typed errors.
2. Register it in `factory.ts`, and add its name to the `adapter` lists in `src/core/config.ts`, `presets.ts`, `webview/src/settingsProtocol.ts` and `package.json`.
3. Add recorded answers under `test/fixtures/providers/<name>/` and run the shared contract suite on it, as `test/contract/openai.test.ts` does. It must pass every case.

## How to add a tool

1. Write it in `src/core/tools/` with `defineTool`: a name, a description the model reads, a strict zod `inputSchema`, a `risk` (`read`, `write`, `exec` or `none`) and `run`.
2. Safety is the tool's job. Open paths with the helpers in `access.ts` (they confine to the workspace and apply ignore rules). Before changing anything: check the write guard, ask through `context.approval`, then call `context.beforeChange()` (the checkpoint). Commands go through the command policy. Treat file and command content as untrusted.
3. Register it in `tools/index.ts`. The `risk` decides which roles may use it (`ROLE_RISKS` in `registry.ts`). For pipeline roles, also add its name to the tool lists in `pipeline/roles.ts`.
4. Test the tool, including hostile input (a path outside the folder, a huge file, a refusal), and check it is refused to read-only roles. Document it in [TOOLS.md](TOOLS.md).

## How to add a role

To change how an existing role behaves, no code is needed: see [custom agents](guides/CUSTOM_AGENTS.md).

A **new built-in role** is a bigger change, because the Pipeline calls its roles by name. Open an issue to agree the design first. It touches:

1. `ROLE_NAMES` in `src/core/pipeline/types.ts` and its definition in `roles.ts` (prompt, tools, write scope, step limit, blanks).
2. The prompt in `src/core/prompts/` with an identical copy in `reference/prompts/`.
3. Permissions: `ROLE_RISKS` in `tools/registry.ts`, and `safety/writeGuard.ts` if it writes.
4. A step that calls it, in `taskEngine.ts` or `orchestrator.ts`.
5. Model choice: the role lists in `src/core/config.ts`, `webview/src/settingsProtocol.ts` and `webview/src/settings/RolesTable.tsx`.
6. The screen: lanes in `webview/src/state/` and `webview/src/pipeline/`.
7. Scripted pipeline tests, including that it cannot do what it must not.

## Sending a change

One topic per pull request, with its tests. Say what you checked by hand. By contributing you agree your work is licensed under Apache-2.0.
