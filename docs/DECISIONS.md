# DECISIONS (ADRs). Change only with a new entry, never silently.

| # | Decision | Why |
|---|---|---|
| 1 | Own agent engine, not a wrapper around Claude Code or any CLI | Must work with every provider and control the loop, tools and verification |
| 2 | TypeScript strict, ESM-style source, bundled with esbuild | Standard for VS Code, fast builds, one tool for host and webview |
| 3 | Hexagonal: core has no `vscode` import, uses ports | Testability, reuse, clean open-source story |
| 4 | Providers via `fetch` and own SSE parser, no vendor SDKs | Few dependencies, same code path for all providers, smaller bundle, fewer supply-chain risks |
| 5 | Native tool calls with XML fallback | Strong models use native; small or local models often cannot |
| 6 | Search/replace `edit_file` plus `write_file` | Cheaper and more reliable than rewriting whole files |
| 7 | Shadow git repo for checkpoints | Does not touch user history; captures untracked files; proven approach |
| 8 | Role permissions enforced by tool policy, not by prompts | Models can ignore prompts; code cannot be ignored |
| 9 | No telemetry, no backend, no account | Trust and privacy are part of the product; keeps cost at 0 |
| 10 | React webview with own CSS using `--vscode-*` variables | Microsoft's webview UI toolkit is deprecated |
| 11 | License Apache-2.0 | Permissive with patent grant; common for this category |
| 12 | Vitest for tests, test-electron for integration | Fast, free, standard |
| 13 | Append-only JSONL event log per run | Replay, resume, debugging, report generation |
| 14 | MCP, browser tool, image input deferred to v0.2 with extension points | Focus on an excellent core first |
| 15 | Do not copy code from other projects | Write original code; read public docs only for ideas. Any adapted snippet needs license check and NOTICE entry |
| 16 | Bedrock and Vertex deferred to v0.2 | Need request signing or OAuth |
| 17 | Provider `stream()` throws typed errors; there is no error StreamEvent | One failure path: callers cannot forget to check for it |
| 18 | `@testing-library/dom` added as a dev dependency (MIT) | `@testing-library/react` needs it; approved by the owner in T18a |
| 19 | Command rules and protected paths are built in and shown read-only in settings; imports can only add test patterns and never turn on approval skipping | An editable list could loosen safety; needs its own design (T20c) |
| 20 | A custom role file in `.apex/agents` can only narrow a built-in role (fewer tools, write scope `none` or the same); it never adds tools or write rights | A downloaded project must not be able to loosen safety. Bad files are skipped with a friendly note (T22) |
| 21 | The test command always runs through `execute_command` (policy, approval, time limit); the exit code alone decides pass or fail; numbers read from output are extra detail. `apex.testCommand`, when added in T24, must be application-scoped so a repository cannot choose the command | A model or a downloaded project must not be able to fake a pass or run its own command unasked (T23) |
| 22 | The run and task move tables in `core/pipeline/runState.ts` are the source of truth (PIPELINE.md lists only the names). A run is only saved if it can be read back (size caps, status matches gate, finish time matches status, unique task ids) | An illegal move or an unreadable save must fail loudly, not lose a run (T24a) |
| 23 | The demo pipeline command is declared in `package.json` but hidden from the Command Palette by `when: apex.devMode`; the extension registers it and sets that context only when started in development mode (F5). Demo runs are recognised by their requirement text and cannot be resumed or restored | Hidden and unregistered in a packaged build, while still visible in F5. If a stricter rule is wanted (taking the entry out of the manifest when packaging), add a `vsce` pre-publish step (T25e) |
| 24 | The host decides the mode (Ask, Act, Pipeline) and the screen only shows it; an untrusted folder is Ask only, enforced in the chat controller, the pipeline's single door `claim()`, and the agent (which starts as Ask) (T27b) | The status bar, buttons and slash commands cannot disagree, and a hidden or stale button cannot unlock writes in a folder the user has not trusted |
| 25 | `.apex/agents` is not read at all in an untrusted folder, and `loadRoles` requires the `trusted` flag (a host that does not say gets "not trusted"). The project rules files are also not read when untrusted (T28b), and the host's default is "not trusted" (T27d, T28b) | A downloaded project must not change how the team works before the user trusts it; forgetting to wire trust fails safe |
| 26 | The release workflow publishes to Open VSX with `ovsx` 1.5.0 (EPL-2.0), installed only in the publish job, with install scripts off, and only when `OVSX_PAT` exists; approved by the owner in T33 | It is the official tool for Open VSX. EPL-2.0 is not on the allow-list, but the tool is never shipped. Tokens are visible only to the step that publishes, and pre-release tags are never published |
| 27 | The product is called Karigar, not APEX; chosen by the owner in T34. Commands, settings (`karigar.*`), project files (`.karigar/`, `.karigarignore`, `.karigarrules`, `KARIGAR.md`) and code names changed with it, with no support for the old ones. Entries above this one use the old name | "APEX" is crowded with other AI coding extensions, Salesforce Apex and Oracle APEX. Nothing had been published, so no user had settings to carry over |
| 28 | Office files are read and made with our own small zip and XML code; PDF uses `pdfjs-dist` 4.x (reading) and `pdf-lib` (making), approved by the owner on 2026-12-11, built into a separate `out/pdf.js` loaded on first use. PDF.js 5 and later need a newer Node than some VS Code versions ship | A document library for Office would add weight for what we need; the PDF format is too large to write ourselves |
| 29 | Plug-in tools use our own small MCP client (Streamable HTTP and stdio), not the SDK library. "No network calls except to the provider" now reads "and to MCP servers the user added". Ask mode and Pipeline never use them; every call is approved. | The owner asked for MCP servers on 2026-12-13. No new dependency, and only a small part of the protocol is needed. |
