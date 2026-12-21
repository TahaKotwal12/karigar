# Review notes

Small limits and follow-ups written down at each task's review, oldest first. This is a history: **some of these have been fixed since** (for example the settings page now exists). Check the code before acting on one. What is planned is in [ROADMAP.md](ROADMAP.md); what users should know is in [LIMITATIONS.md](LIMITATIONS.md).


## Small safety gaps noted at T9 review

- Some download-and-run forms are "ask" instead of "deny" (`bash -o pipefail -c "$(curl x)"`, `powershell -ExecutionPolicy Bypass -Command "$(irm x)"`, `eval x "$(curl x)"`).
- Redaction keeps values that look like code (`password=abc()`, `PASSWORD=config.Sup3rSecret`).
- Probably harmless commands that are still denied: `curl ... | node -e "..."`, `find ~ -name rm`.
- `isSensitiveWrite` does not cover `.gitmodules`.

## Small write-tool limits noted at T11 review

- A model cannot add a new line that really contains one of the tool-result marks (for example `"<\/system>"`): the backslash is removed (the user sees it in the diff).
- A file without a final newline can gain one if the new text ends in several.
- On Windows, a failed save over a read-only file might leave a `.apex-tmp-*` file behind (untested).

## Small command-tool limits noted at T12 review

- An approved command can itself change `package.json`; a later `npm test` may then still run unasked.
- `ls -R`, when auto-approved, also lists the names of ignored files.
- The output panel is not live: output appears when the command ends.
- Resuming a task (T16) must keep the "sensitive file written" flag.
- On Windows, a program left behind by a finished shell (for example with `start /b`) is not killed.

## Small context-management limits noted at T14 review

- When the system prompt, tools and request only just fit, each turn may summarise again (the user is warned).
- When a summary fails, messages typed after the previous summary are dropped.
- A model could copy the "characters left out" marker from a shortened old `write_file` into a new write; the T13 prompt should warn.
- Size limits assume about 4 characters per token, which is generous for Chinese, Japanese and Korean text.

## Checkpoint limits noted at T15

- Snapshots are never cleaned up; the storage folder grows.
- Empty folders are not recorded.
- Two editor windows on the same folder share one shadow repository and are not coordinated.
- Once checkpoints switch off (project too big, repeated failures), restore is unavailable too, because it first needs a full safety copy.
- A folder that stopped being its own git repository is offered for deletion on restore (it still needs approval).
- On Windows, git may follow folder junctions and copy outside files into the shadow repository (untested).
- Network folders (`\\server\share`) and whole drives have no checkpoints.
- A link that points to a folder is not recorded in snapshots.

## Agent loop limits noted at T13a

- Pressing Stop while a new run is still waiting for an earlier command, or loading rules, drops the new message. That wait is also silent.

## Usage and budget limits noted at T13b

- Requests that fail before any output (including the provider's own retries), a native tool call cut off while its input was streaming, and a summary that fails partway are not counted, so totals can be below the real bill.
- The budget is checked between requests: one large reply can go over it.
- `loop.ts` is slightly over 300 lines.

## Session storage limits noted at T16

- Two editor windows opening the same session are not coordinated: the second one would mark a running task interrupted.
- Secrets are recognised by shape, so one that looks like ordinary text is saved. After resuming, the model sees "[redacted]" where one was hidden.
- At most 6 log files per session are kept; the oldest part of a very long transcript is dropped (the conversation itself is kept).
- Sessions are never deleted automatically.
- If a hidden secret was inside a tool call, the provider's signature is dropped with it; Gemini thinking models may then refuse the resumed chat (untested).
- A secret split across two streamed pieces can reach the saved transcript if something else is logged between them or the text passes 64 KB.
- A sensitive write that finishes after a stopped run has ended is only recorded when the next run starts.
- Two calls with the same id inside one reply keep only one result when resumed.
- The setting autoApproveReads is stored but not used yet: ordinary reads never ask, and a read of a secrets file (.env) always asks.
- The diff opener (src/host/diffView.ts) has no automated test because the tests have no VS Code stand-in; try it by hand with F5.
- "Always allow in this chat" is forgotten on New chat, and a pending card is cancelled when the chat is closed.
- A file longer than 50,000 characters cannot be edited inside the chat card; use View diff for it.
- Settings are changed in settings.json until the settings page (T20) exists.
- src/host/controller.ts is about 420 lines: split the event-to-card translation from the message handling.
- The slash menu only lists planned commands (/plan, /ask, /act, /clear) as "coming soon"; they do nothing yet.
- The @file menu looks at most 5000 names, 12 folders deep; a larger project may not show every file.
- Opening a saved chat from another folder is refused; chats are listed only for the open folder.
- Long chats draw the newest 100 items and add 100 at a time; there is no true virtual scrolling.
- The settings service and controller (T20a) are not connected to a settings tab or to extension.ts yet; T20b does that. Cancel for a running test is only on closing the tab.
- Settings tab (T20b) shows providers and model abilities only. Roles, safety, budget and import/export come in T20c; the first-run welcome in T20d. Closing the tab with an unsaved form drops it without asking.
- Command allow/deny lists and protected paths are built in and shown read-only in the settings tab (T20c); user-editable lists need a design that cannot loosen safety. Only test path patterns, the command time limit and the three approval switches can be changed.
- Export and import use copy and paste text; saving to or opening a file needs a file-dialog port (T20c).
- Imported roles that point at a model setup missing from the file are ignored with a note in settings problems.
- The first-run card does not come back after "Skip for now" within the same session, and after a failed test the key must be typed again (the form never keeps it). The sidebar and the settings tab do not update each other live.
- If the chat view is hidden between saving and testing in the first-run card, it is rebuilt and the card no longer shows (a provider now exists); the user can test in Settings. The card is not unit-tested at the message-routing level (webviewProvider.ts).
- Role shell check (T22) is a safety net: a script or interpreter (for example `python -c`) can still write a test file. The verification step (T23) hashes test files to catch this.
- The reviewer has no git-diff tool; the diff is put into its prompt (T22).
- Verification (T23) is not connected to a run yet: the orchestrator (T24) must take the tamper snapshot after the Tester step and after each Developer attempt, pass warnings to the Reviewer, and declare `apex.testCommand` as an application-scoped setting (ADR 21).
- Test output parsing covers vitest/jest, pytest, go test (verbose) and cargo test; other runners just show no numbers. go test without `-v` gives no counts.
- The tamper snapshot skips symlinks, build folders (node_modules, dist, build, target, venv) and reads files up to 1 MB (bigger ones are compared by size only).
- Tamper check limits (T23): files over 1 MB are compared by size only; symlinks are skipped; at most 20000 files are looked at and 3000 test files hashed (a warning says when the check is incomplete); `dist`, `build`, `out`, `target`, `coverage` are skipped only at the project top. Not covered: `vite.config.*`, Makefiles, nested package.json files, test setup files outside test folders.
- Baseline labels (failing, already_passing, broken) and the "no tests ran" and "exit success but failures mentioned" notes read text that a test could print, so they are advisory; the exit code alone decides pass or fail. pytest collection errors count as failures, so they can look like "failing". T24 must handle the AbortedError that `runVerification` throws when the user stops a run.
- Run state (T24a): a role that asks a question (`waiting`) is returned as is; T24b must decide what the pipeline does with it (plan: treat it as a failed step with the question shown). `apex.testCommand` is declared and read but not shown in the settings tab yet. The run folder list has no clean-up of old runs.
- A refusal by a safety rule (developer writing a test, a blocked command) now also sends a `warning` event from the agent loop. T22 stored the warning on the tool result but never sent the event; this was found and fixed in T24a.
- Task engine (T24b): a tamper warning is shown to the Reviewer and the report but does not by itself stop a task from passing; the Reviewer prompt treats it as HIGH. T24c may decide to block an approval when tests were changed. The Reviewer gets its diff from `deps.diffOf`; until T24c wires a real one the prompt says the change is not available as text. A Developer that stops early (step limit, loop) still gets its code tested. A provider failure in any role fails the task without a retry.
- Task engine (T24b), for T24c: trust the outcome `status` and `reason`, not `task.status` (a task that never started stays pending; a stopped one stays at its step). `runTask` accepts a pending task, or a failed one (restarted from pending); `maxAttempts` counts attempts already made, so a retry after a gate needs a larger number. In unverified mode (no test command) the Tester is skipped. An unexpected error in a step becomes a failed outcome (`role_failed`), not a throw.

- Orchestrator (T24c): a retry from the "retries exhausted" gate restarts the task from the Architect (the engine always begins there). Choosing "continue" at the budget gate lifts the limit for the rest of the run. A planner question (`waiting`) fails the run. The final verification uses the same tools as the roles. `maxRetries` defaults to 3. Resume and abort polish are T24d. The real `GatePort` UI is T25.
- Orchestrator (T24c), for T24d: "continue" at the budget gate is kept only in memory, so a resumed run would ask at the budget gate again; save it on the run when resume is built. `gateStep` on a run with no gate throws `AbortedError`; a `PipelineStateError` would be clearer. The test "stops walking an enormous tree" in `hostile.test.ts` can time out when the whole suite runs on a busy machine (it passes alone).

- Resume (T24d): there is no separate "interrupted" run status. A run the program lost mid-way keeps its last saved status (running, verifying or waiting) and `resumeRun` continues it; a run the person stops is `stopped` and is final. The screen (T25) should offer "Resume" for any unfinished run found by `RunStore.list()`. A role that was running is run again from the Architect, so its tokens are spent twice. The budget "continue" choice is still not saved on the run, so a resumed run asks again at the budget gate. `orchestrator.ts` is 351 lines, over the 300 guide.

- Pipeline host bridge (T25a): the controller is tested but not attached to the extension yet; the real `BuildPipeline` and the wiring are T25a2. Only one run at a time. A gate answer for an old gate gets a "no longer open" notice. Resuming a run that was waiting at a gate starts the driver again, so closing and reopening the window loses nothing. Events are sent live only: a reloaded view gets the saved run, not the old events (T25b must rebuild lanes from `events` of the store if it needs them).
- Pipeline host bridge (T25a), after review: every message to the view goes through one door that hides secrets in the whole message, checks its shape and never throws. Closing or detaching the view stops the run (it is saved and can be resumed). A run slot is taken before anything is awaited, so two quick clicks cannot both start. Not done: `gateDecisions` casts its result to `DecisionFor`, so a drift between a schema and the type is not caught by the compiler (a test per gate covers today's shapes); resources a failing `build` leaves behind are not cleaned up (T25a2).

- Real pipeline build (T25a2): the cost total uses the default model's prices for every role, so with different providers per role the cost is approximate. A role that has no model of its own uses the default one. The accept-gate "restore" and the Restore button both ask through an approval card. The pipeline and the chat share one shadow-git per folder but can still run at the same time; ShadowGit queues its own calls. Not tested against a real provider: only fakes and the demo model.
- T25a2 after review: the Reviewer's diff now starts at the run's saved start checkpoint (so it is right after a resume too); with no baseline it says the change is not available. Cost is priced with the model of the role that is running (roles run one at a time). Not done: the chat and a pipeline run can still edit the same folder at the same time (a busy check between them is not built); the Restore card path through `host.restore` is not tested end to end because it needs a working git (only the error path is). `extension.ts`: the chat's "waiting for approval" notice now shares a small helper with the pipeline's; its behaviour is the same.
- Pipeline view model (T25b): a custom role (from `.apex/agents`) has no lane, so its events are ignored. Events are live only: after a reload the lanes of finished tasks are empty (only statuses come from the saved run); T25d may feed `RunStore.events` through the same reducer to fill them. A stopped run shows its working lane as `stopped`. The verify lane cannot tell which task a check belongs to except by "the task that ran last", which holds because tasks run one at a time.
- T25b after review: the baseline check is recognised by the saved task step ("testing"), so a reloaded view labels it right; a reloaded view shows the lanes of a passed task as done (only an unverified run shows the Tester and test runs as skipped) and a failed task's lane as the Developer when it did not see it. A lane keeps its last 400 items and a message at most 50,000 characters. The "attempt" on a lane counts how often that lane started in this view; the task's own `attempts` (saved) counts Developer attempts across resumes. T25c should show the lane count on the lane and the saved attempts on the task, and say which is which. The extra phases beyond the spec's five (loading, planning, interrupted, stopped) are on purpose: they are the states a real run is in.
- Pipeline screens (T25c): no run history, Resume button, checkpoint Restore buttons or demo command yet (T25d). The Planner lane and the final-check lane are single buttons above and below the stepper. Lane "N×" is how often that lane started in this view; "attempts used" on a task is the saved Developer attempts. Switching to Chat unmounts the chat transcript, so its scroll position resets. Seen only in tests (jsdom), not yet in a real editor: look at it with F5 once T25d adds the demo command.
- History, resume and restore (T25d): only the run on screen can be restored (a past run in the list can only be resumed if unfinished; opening a finished past run to read it is not built). Replayed events have no timestamps, so a reloaded lane shows almost no time. The replay is capped at the newest 5000 events. Live events wait while the stored ones are read, and the overlap is dropped by comparing the events themselves (a secret hidden in the stored copy but not the live one could show twice). The replay sends up to 5000 events one by one, which may be slow on a very long run, and drops the oldest ones (early lanes can be partial). A reloaded checkpoint has no name of its own, so it reads "Checkpoint N".
- Demo pipeline (T25e): the command is declared in the manifest but hidden and unregistered outside development; a stricter rule (remove it from the manifest when packaging) needs a vsce pre-publish step. Demo runs show in the history list like others. Not tried in a real editor yet.
- Proof report builder (T26a): not saved or shown yet (T26b saves it and asks the summarizer, T26c shows it). Events carry no clock, so the timeline is an order only and per-role time is not in the report. A task with only one test run shows it as "before". Which model each role used must be passed in by the caller (`models`); the events do not say. A run stopped after pressing Restore is FAILED on purpose (its changes were put back).
- Proof report saving (T26b): the summarizer's cost is in the report but not in the live totals (it runs after the run ends). The 120-word limit is asked for in the prompt but only a 1500-character cap is enforced. The failure "proof report could not be written" is shown on screen only, not saved in the run. A crash between report.json and report.md can leave a new JSON beside an old or missing Markdown; resuming rewrites only a missing report. Leftover .tmp files after a crash are not cleaned up.
- Report screen (T26c): the diff in the Report tab is plain text (no colours). Copy summary needs clipboard permission from the webview; if refused, a short message is shown. Open Last Report uses the newest run that has a report, not necessarily the one on screen. The demo run (T25e) is a real run for reports.
- Mode switcher (T27b): the mode is not saved with a chat, so a reopened chat starts in the last chosen Ask or Act. The hint asks the host about every pause in typing (cheap, no model). Chat history for a chat that was Ask is not marked as Ask. The Pipeline screen still has its own requirement box; "Use Pipeline" does not copy the typed text into it.
- Slash commands (T27c): commands and their replies are shown but not saved with the chat, so a reopened chat does not show them. The old placeholders /plan and /clear were dropped (/new replaces /clear). Commands defined by users in files (for example `.apex/commands`) are not built; only code can register commands. Arguments are one text; no quoting rules.
- Untrusted folders (T27d, closed in T28b): the project rules files are no longer read in a folder the user has not trusted (`SessionOptions.trusted`, `untrustedRules`); the user is told which files were skipped. All `apex.*` settings are application-scoped, so a folder cannot change them.
- Custom roles (T27d): only a file that overrides a built-in role changes the Pipeline; a file with a new name is loaded but nothing calls it (a way to add steps is not designed yet). The role files are read when a run starts, so a change needs a new run. Roles read in a trusted folder are not shown in the UI; only problems appear as warnings in the run.
- Security documents (T28a): the contact in `SECURITY.md` is a placeholder (`<SECURITY CONTACT ...>`) the owner must fill in before the first release (or turn on GitHub private vulnerability reporting). `@testing-library/dom` and `@vitest/coverage-v8` are not on the CLAUDE.md allow-list: owner to approve or remove. Moderate `npm audit` findings in dev-only packages inside `@vscode/vsce` (7 at T28d) are accepted until vsce releases a fix; re-check each release.
- Injection (T28b): the model-written summary that replaces old steps when a long chat is shortened (`condense.ts`) is inserted as plain text with a label, not inside an `untrusted_data` block, and has no scenario test; a hostile file the summarizer read could be paraphrased into it (approval and command policy still hold). Symlinked rules files rely on the folder-confinement check and have no test of their own. Listed in `docs/LIMITATIONS.md` (T28d).
- Secrets on screen (T28d), for T30: the live Pipeline screen hides keys one streamed piece at a time, so a split key stays visible (hold back the last unfinished word, or let the screen replace a message). The Chat screen re-checks the whole reply as it grows; since T30b long replies are re-checked in steps of 1%, so the work no longer grows with the square of the length.
- Bench (T29a): a task on TypeScript needs Node 22.6+, so on the Node 20 CI job its test checks the clear refusal instead. A model that adds a module shadowing the test framework (for example its own `unittest.py`) could fake a pass. Token numbers from `--fake` are estimates.
- Bench pipeline mode (T29b): one model for every role; token counts leave out the proof report's summary; no budget limit beyond the task's `maxMinutes`.
- Test output reading: when a `before` hook crashes in Node's test runner, the cancelled tests count as failing, so a baseline says "failing" rather than "broken". pytest collection errors count as failures too. With `pytest -q`, a unittest summary captured inside the output can be read in place of pytest's.
