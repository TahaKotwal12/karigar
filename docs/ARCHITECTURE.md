# Architecture

How the code is put together today. A test (`test/unit/docs/userDocs.test.ts`) fails when a source file is added or removed and this page does not follow.

## Big picture

    Webview (React)  <-- checked postMessage -->  Extension host (Node)
                                                    |
                                     src/host: adapters over VS Code
                                                    | implements ports
                                     src/core: plain TypeScript, no vscode
          agent loop | pipeline | tools | providers | safety | checkpoints | storage
                                                    |
                              fetch() to the provider the user configured

**The one rule:** `src/core/**` never imports `vscode` (ESLint enforces it). It reaches the outside world only through **ports**, the interfaces in `ports.ts`. Think of wall sockets: `src/host` plugs VS Code in, tests plug in fakes, and `bench/` plugs in plain Node.

## What happens to one chat message

1. The webview posts `send` to `controller.ts`.
2. A slash command is answered locally. Otherwise `sessionAgent.ts` builds an `AgentSession` from the settings (first message only).
3. `loop.ts` writes the opening prompt, fits the history into the model's window and streams a reply from the provider.
4. For each tool call, the tool registry checks the role may use it and the input fits; the tool checks the path or command, asks for approval, takes a checkpoint and acts.
5. Results go back to the model until it calls `attempt_completion`, asks a question, hits a limit or is stopped.
6. Every step is an `AgentEvent`: shown on screen and appended to the chat's log.

## Core data types (`types.ts`)

- `Message { role: 'user' | 'assistant'; content: Block[] }`, where a `Block` is `text`, `tool_use`, `tool_result` or `reasoning`.
- `ToolSpec { name, description, inputSchema (zod), risk: 'read' | 'write' | 'exec' | 'none' }`.
- `ModelCaps { contextWindow, maxOutput, nativeTools, vision, reasoning, inputPricePerM?, outputPricePerM? }`.
- `StreamEvent`: `text_delta`, `reasoning_delta`, `reasoning_done`, `tool_call`, `usage`, `done`. Failures are thrown as typed errors, never sent as events.
- `AgentEvent`: everything the screen and the logs see (messages, tool and approval steps, checkpoints, usage, roles, test runs, retries, gates, warnings, errors, the end of a run).

## Folder map

### `src/`

`extension.ts` is wiring only: it creates the adapters and controllers and registers commands.

### `src/core/`

| File | Job |
|---|---|
| `types.ts`, `ports.ts` | Shared shapes and the ports |
| `config.ts` | Reads and checks settings; defaults |
| `editorRequest.ts` | The messages made from code highlighted in the editor |
| `images.ts` | Which pictures may be sent to a model: kind (from the bytes) and size |
| `agent/pictures.ts` | Keeps requests small, and takes pictures out when a model refuses them |
| `documents/` | Word, Excel, PowerPoint and PDF. Reading: `read.ts` (by file ending), `readWord.ts`, `readSheet.ts`, `pdfRead.ts`. Making: `writeWord.ts`, `writeSheet.ts`, `pdfWrite.ts`, `markdown.ts`, `formula.ts`. Our own `zip.ts` and `xml.ts` for Office files. `attach.ts` writes attached files into a message. `pdf.ts` is built into `out/pdf.js`, loaded only when a PDF is used |
| `errors.ts`, `logger.ts`, `redactValue.ts` | Typed errors with a plain `userMessage`; a logger that hides secrets |
| `events.ts`, `ids.ts`, `index.ts` | Event helpers, ids, exports |

**`providers/`** talks to AI services with `fetch`, no vendor SDKs.

- `types.ts` (`LLMProvider`: `capabilities`, `stream`, `listModels`, `testConnection`), `registry.ts`, `factory.ts` (settings entry to connector), `connect.ts` (adds what the model list says the model can do)
- OpenAI-compatible: `openai-compatible.ts`, `openaiRequest.ts`, `openaiResponse.ts`, `openaiModels.ts`
- Anthropic: `anthropic.ts`, `anthropicRequest.ts`, `anthropicResponse.ts`, `anthropicModels.ts`
- Gemini: `gemini.ts`, `geminiRequest.ts`, `geminiResponse.ts`, `geminiModels.ts`, `geminiSchema.ts`
- Shared: `adapter.ts`, `http.ts` (timeouts, errors, no redirects), `retry.ts`, `sse.ts` (stream parser)
- `presets.ts` (ready-made addresses), `fake.ts` (scripted provider for tests), `demo.ts` (the `karigar.demoMode` script)

**`toolcalls/`**: two ways for a model to use tools. `native` uses the provider's function calling; `xml` describes the tools in the prompt and reads tags out of the streamed text, for models without tool support. The loop only sees normal `tool_call` events. `select.ts` picks (from `capabilities.ts`, or the model setting); `native.ts`, `xml.ts`, `xmlParser.ts`, `xmlPrompt.ts`, `xmlSchema.ts`, `types.ts`.

**`tools/`**: the only way the model touches anything.

- `registry.ts` is the single door: which role may use which tool, input checks, output cap, errors turned into words. `index.ts` registers the eight tools, `types.ts` defines `ToolContext`.
- Read: `readFile.ts`, `listFiles.ts`, `searchFiles.ts` (with `walk.ts`, `matchLines.ts`, `access.ts`)
- Write: `writeFile.ts`, `editFile.ts` (with `editApply.ts`, `looseMatch.ts`, `editHint.ts`, `textFormat.ts`, `diff.ts`, `commitWrite.ts`). All edits of a call apply, or none.
- Documents: `createDocument.ts` makes .docx, .xlsx and .pdf files; the approval card shows the words, and the same write guards apply.
- Command: `executeCommand.ts`, `autoRun.ts` (may it run unasked?), `commandEnv.ts` (no secrets in the child's environment)
- Big projects: `codeTools.ts` (`project_overview`, `find_symbol`, `file_outline`; chat only), `overview.ts`, `readable.ts` (which reported files the model may see). The editor side is `src/host/codeIndex.ts`. `impact.ts` uses the same code engine to add a "Used by other code" list to a file-change approval card; the card asks for it only when it is shown, waits at most five seconds, and a failure there never stops the question.
- Editor: `getProblems.ts` (`get_problems`: the Problems panel; chat only, ignored and secret files left out)
- Talk: `askFollowup.ts`, `attemptCompletion.ts`. `schema.ts` turns zod into JSON Schema.

**`mcp/`**: plug-in servers (Model Context Protocol). `config.ts` (the setting; which addresses are safe), `client.ts` (hello, list tools, call), `rpc.ts` (message shape), `http.ts` (a server at an address), `tools.ts` (server tools as Karigar tools, each call approved), `presets.ts` (ready-made entries). The program-on-this-computer side is `src/host/mcpProcess.ts`; `src/host/mcpHub.ts` connects servers when an Act chat first needs them and shares them between chats.

**`safety/`**: the limits that no prompt can change.

- `confinement.ts`: every path must stay inside the workspace, after links are resolved
- `commandPolicy.ts`, `commandRules.ts`, `shellParse.ts`: refuse, ask, or allow a command
- `writeGuard.ts`, `roleCommands.ts`: who may write what (Developer no tests, Tester only tests)
- `ignore.ts` (`.gitignore`, `.karigarignore`, secret files), `redact.ts`, `injection.ts` (marks tool output as data)

**`agent/`**: the loop.

- `loop.ts` with `opening.ts`, `prompts.ts`, `environment.ts`, `rules.ts` (project rules files)
- `reply.ts`, `dispatch.ts`, `turn.ts` (retries a cut-off reply), `abortable.ts`, `recovery.ts`
- `context.ts`, `condense.ts`, `shrink.ts`, `tokens.ts`, `history.ts`: keep the request inside the model's window. Large tool results are capped, old ones trimmed, then old turns summarised; a tool call is never separated from its result
- `guards.ts` (same call three times), `usage.ts` (totals and budget), `mentions.ts` and `suggest.ts` (`@` files)

**`pipeline/`**: the team. Behaviour is specified in [PIPELINE.md](PIPELINE.md).

| Part | Files |
|---|---|
| Words and state | `types.ts`, `runState.ts` (allowed moves), `runSchema.ts`, `runStore.ts` (`state.json`, `events.jsonl`, reports), `hideRun.ts` |
| Driving | `orchestrator.ts`, `runGates.ts`, `gates.ts`, `gateDecisions.ts`, `resume.ts` |
| Planning | `planner.ts`, `planSchema.ts`, `planEdit.ts` |
| One task | `taskEngine.ts`, `taskRoles.ts`, `taskParse.ts`, `taskTypes.ts`, `roleRunner.ts`, `reviewDiff.ts` |
| Roles | `roles.ts` (profiles and `.karigar/agents`), `frontMatter.ts` |
| Proof | `verify.ts` (runs the tests; only the exit code counts), `testCommand.ts`, `testOutput.ts`, `tamper.ts` |
| Report | `report.ts` (verdict from facts), `reportEvents.ts`, `reportDiff.ts`, `reportMarkdown.ts`, `reportSchema.ts`, `reportWriter.ts` |

Roles reuse the same agent loop with a different prompt, tool list, model and write permission. The state is saved after every step, so a run lost to a crash can be resumed (a normal shutdown pauses it the same way; only the person's Stop ends a run). A gate answer is checked against the gate that is really open.

**`checkpoints/`**: a second, private git repository in the extension's storage, with the workspace as its work tree (`shadowGit.ts`, `repo.ts`, `guards.ts`, `restore.ts`). The user's `.git` is never read or written, and git runs without the user's config or hooks. A snapshot is taken after approval, right before a change. Ignored files, `.env` files and nested repositories are not captured; above 20,000 files or 500 MB checkpoints switch off with a warning. Restore saves the current state first, deletes added files only after approval, and never overwrites content that safety snapshot does not hold.

When the editor's code engine does not know a searched name, `wakeEngine.ts` (host) loads one source file per language (TypeScript/JavaScript, Java, C/C++, Python, C#, Go, Rust, Kotlin, PHP, Ruby, Swift) from the first folder, never an ignored or secret one, and the search is tried again.

In a chat, when those snapshots are off (a very big project, no git), `chatCheckpoints.ts` falls back to `journal.ts`: a copy in memory of each file the write tools are about to change.

**`storage/`**: `sessions.ts`, `eventLog.ts` (append-only JSON lines), `replay.ts`, `redactEvent.ts`.

**`settings/`**: the settings page's logic without VS Code: `providerSettings.ts` (keys are write-only), `generalSettings.ts`, `configTransfer.ts` (export and import; an import can never switch on auto-approve), `index.ts`.

**`modes/`** (`modes.ts`, `recommend.ts`, `index.ts`): Ask, Act, Pipeline and what an untrusted folder allows. **`slash/`** (`builtins.ts`, `parse.ts`, `registry.ts`, `types.ts`, `index.ts`): the `/` commands. **`diagnostics/`** (`bundle.ts`, `names.ts`, `places.ts`): the debug bundle, built from a list of what may go in. **`prompts/`**: the role prompts, kept equal to `reference/prompts/` by a test.

### `src/host/`

| Area | Files |
|---|---|
| Ports | `fileSystem.ts`, `terminal.ts`, `runProcess.ts`, `git.ts`, `secrets.ts`, `settings.ts`, `approval.ts` (approval cards), `diffView.ts` |
| Chat | `webviewProvider.ts`, `webviewHtml.ts` (page and content security policy), `controller.ts`, `sessionAgent.ts`, `sessionSetup.ts` (model, folder, checkpoints, key hiding), `chatHistory.ts`, `fileSearch.ts`, `streamedText.ts`, `sentPictures.ts`, `sentFiles.ts`, `pdfLoader.ts`, `dictation.ts` (microphone button: opens Windows voice typing) |
| Pipeline | `pipelineController.ts` (one run at a time; shows the gates), `pipelineBuild.ts` (builds a run from settings), `pipelineDemo.ts` (scripted run, F5 only), `replay.ts` |
| Settings and commands | `settingsPanel.ts`, `settingsController.ts`, `commands.ts`, `providerCommands.ts`, `providerPicker.ts`, `ids.ts`, `index.ts` |
| Code | `codeIndex.ts` (asks VS Code for symbols, uses and the file list) |
| Editor | `editorCommands.ts` (right-click entries), `problems.ts` (reads the Problems panel) |
| Plug-ins | `mcpHub.ts`, `mcpProcess.ts`, `mcpCommands.ts` (Add and Manage menus), `guarded.ts` (plain error messages for menu commands) |
| Support | `folders.ts` (only the first workspace folder), `tabs.ts`, `logBook.ts` (the Karigar output panel), `diagnostics.ts`, `debugBundle.ts` |

### `webview/src/`

A React page, built to `out/webview/`. It holds no secrets, imports no core code and takes its colours only from `--vscode-*` variables.

- `main.tsx`, `App.tsx`, `bridge.ts`, `styles.css`
- Messages, checked with zod on arrival: `protocol.ts` (chat), `pipelineProtocol.ts`, `settingsProtocol.ts`. Each controller ignores the others' messages.
- `settings/PluginsPanel.tsx`: the plug-in section of the settings page.
- `state/useActOffer.ts` and `state/needsAct.ts`: Ask mode offers Act. The host side of the context meter is `src/host/contextMeter.ts`, and of "Undo last changes" is `src/host/chatUndo.ts`. What may be hidden on screen is decided in `src/host/viewSafe.ts`.
- `components/`: `Header.tsx`, `UsageBar.tsx`, `ActOffer.tsx`, `UndoBar.tsx`, `StatusLine.tsx`, `ModeBar.tsx`, `Transcript.tsx`, `Cards.tsx`, `ApprovalCard.tsx`, `InputBox.tsx`, `ReadAloud.tsx`, `MicButton.tsx`, `Attachments.tsx` (pictures to send), `Menus.tsx`, `HistoryList.tsx`, `Markdown.tsx` (raw HTML shown as text, then sanitized)
- `state/`: `useChat.ts`, `useAttachments.ts`, `readPicture.ts` (kind, size, smaller copy), `transcript.ts`, `mention.ts`, `usePipeline.ts`, and a pure reducer for the pipeline view: `pipelineView.ts`, `pipelineEvents.ts`, `pipelineConversation.ts`, `pipelineLanes.ts`, `pipelineTypes.ts`
- `pipeline/`: `PipelineScreen.tsx`, `RequirementBox.tsx`, `PlanGate.tsx`, `PlanTask.tsx`, `planDraft.ts`, `GateCard.tsx`, `TaskStepper.tsx`, `LaneDetail.tsx`, `TotalsBar.tsx`, `ReportTab.tsx`, `Checkpoints.tsx`, `RunHistory.tsx`
- `settings/`: `SettingsApp.tsx`, `ProviderForm.tsx`, `RolesTable.tsx`, `SafetyForm.tsx`, `BudgetForm.tsx`, `TransferPanel.tsx`, `useSettings.ts`, `useAnswer.ts`, `validate.ts`
- `welcome/`: `Welcome.tsx`, `useWelcome.ts` (first run)
- `a11y/`: `Announcer.tsx`, `chatNews.ts`, `pipelineNews.ts`, `useReturnFocus.ts` ([ACCESSIBILITY.md](ACCESSIBILITY.md))

## Trust and security

- Only a plain, non-sensitive file write or a safe command may ever skip the approval card, and only when the user switched that on. Everything else that asks, always asks.
- The **host** decides the mode and trust, never the webview. In an untrusted folder: Ask only; rules files and `.karigar/agents` are not read. For rules files, custom roles and the pipeline, a host that does not say "trusted" counts as not trusted. (The chat controller's mode check defaults the other way, so `extension.ts` must always pass trust.)
- API keys live in SecretStorage, keyed to the provider's address, and are never sent to the webview.
- All settings are application scope, so a project cannot change them.
- What is defended and what is not: [SECURITY.md](SECURITY.md), [THREAT_MODEL.md](THREAT_MODEL.md), [LIMITATIONS.md](LIMITATIONS.md).

## Storage

In VS Code's global storage folder for Karigar: `sessions/<id>/` (`meta.json`, `events.jsonl`), `runs/<id>/` (`state.json`, `events.jsonl`, `report.md`, `report.json`), `shadow-git/` and `demo/`. In the project, only what the user puts there: rules files, `.karigarignore` and `.karigar/agents/`.

## Build, test and measure

- `esbuild.mjs` builds two bundles: the extension and the webview.
- `test/unit` and `test/contract` (every provider adapter) and `test/webview` run in Vitest with no VS Code and no network. `test/fakes` holds the fake ports, `test/fixtures` the hostile text and sample streams.
- `test/integration` runs inside a real VS Code. `test/perf` and `scripts/perf.mjs` check size, speed and memory budgets.
- `bench/` runs the core engine from plain Node on small coding tasks with hidden tests ([bench/README.md](../bench/README.md)).

Setting up and extending: [CONTRIBUTING.md](CONTRIBUTING.md). Why things are as they are: [DECISIONS.md](DECISIONS.md).
