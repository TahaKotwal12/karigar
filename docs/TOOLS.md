# TOOLS spec

All tools: input validated with zod, output size-capped, workspace-confined, ignore-aware, return `{ ok, content }` with plain error messages the model can act on.

| Tool | Risk | Behaviour |
|---|---|---|
| read_file(path, startLine?, endLine?) | read | Line-numbered output, max 2000 lines or 100 KB per call with a "truncated, ask for a range" note; binary files refused |
| list_files(path, recursive?, depth?) | read | Respects .gitignore and .karigarignore; max 500 entries with note |
| search_files(pattern, path?, glob?, regex?) | read | Pure Node search (no ripgrep dependency), max 100 matches with 2 lines of context, skips binaries and ignored paths |
| write_file(path, content) | write | Create or fully replace. Atomic write (temp file + rename). Shows diff for approval. Blocks if writeGuard denies path |
| create_document(path, content) | write | Makes a .docx, .xlsx or .pdf from words (Markdown, or CSV for Excel). The card shows the words, which can be edited before saving. Replacing a document loses its formatting, and the card says so. Excel formulas that could reach outside the file are written as text. read_file reads these types and .pptx |
| edit_file(path, edits[{search, replace}]) | write | Exact-match search/replace, each `search` must match exactly once; fallback to whitespace-normalised match; on failure returns the closest candidate lines so the model can fix. All-or-nothing per call. Diff for approval |
| execute_command(command, cwd?, timeoutSec?) | exec | Command policy (allow, ask, deny lists), runs via TerminalPort, output tail captured (last 8000 chars), timeout kill, never inherits secrets env vars |
| ask_followup_question(question, options?) | none | Pauses the loop and asks the human |
| attempt_completion(summary) | none | Ends the loop; summary shown to the user |

## Command policy (core/safety/commandPolicy.ts)
- DENY always: `rm -rf /`, `rm -rf ~`, `sudo`, `mkfs`, `dd if=`, fork bombs, `curl|sh` and `wget|sh` patterns, `git push --force`, `git push` (unless user enables), `chmod -R 777 /`, shutdown/reboot, writing to system paths.
- ASK (default): anything not on the allow list.
- ALLOW (auto when user turns on auto-approve for safe commands): `git status|diff|log|show`, `ls|dir|pwd|cat` inside workspace, test runners (`npm test`, `npx vitest`, `pytest`, `go test`, `cargo test`), `npm run <script>` where script name is in a safe list (test, lint, build, typecheck).
- Chaining (`&&`, `;`, `|`, backticks, `$()`) means the whole command is evaluated as the riskiest part; any denied part denies all.
- Unit-test the policy with at least 60 cases including bypass attempts (quotes, env var expansion, unicode lookalikes, newline injection).

Notes (T9): the policy judges text and is a safety net, not a sandbox. Auto "allow" needs plain characters only and a known program with known flags; everything unclear is "ask". `allowPush` never permits forced or deleting pushes. Auto-run vitest only as `npx --no-install vitest run`. Hidden files and likely secret files are never auto-read.

What the policy cannot do, so the command tool (T12) must: confine and ignore-check every path in `paths`; redact output; `git diff`, `show` and `log -p` print tracked files, so ask first when the changed files include a likely secret; run git with fsmonitor off (external diff and textconv cannot be switched off by environment, so nothing that prints file contents runs unasked); on Windows set `NoDefaultCurrentDirectoryInExePath=1`; stop auto-approving project checks after a write to a file where `isSensitiveWrite` is true (npm scripts run whatever the project says).

## Write guard (core/safety/writeGuard.ts)
`canWrite(role, path)` returns allow or deny with a reason. Defaults: Developer denied on test globs; Tester allowed only on test globs; read-only roles denied everywhere.
Also denies writes to: `.git/`, `.karigar/` (except via Karigar itself), `node_modules/`, `.env*`, files outside workspace, symlink targets outside workspace.

Roles: `agent` (Act mode) may write anywhere not protected; unknown roles may write nothing. Check both the asked and real path (`guardWrite`). Test config files (for example `vitest.config.ts`) are not covered by the default test globs.

## Finding things in big projects
`project_overview` (file names only: folders, kinds, key files; counts stop at 50,000), `find_symbol` (definitions, and uses when asked; falls back to a text search when the code engine knows nothing) and `file_outline` (falls back to lines that look like definitions). All are `read`, chat only (Ask and Act), and leave out outside, ignored and secret files.

## get_problems
Reads VS Code's errors and warnings (at most 100, errors first). Risk `read`; offered in Ask and Act chats, not in the Pipeline. Files outside the folder, ignored files and secret files are left out. It waits briefly for the language service to finish.

## Plug-in tools (MCP)
Named `mcp__<server>__<tool>`, risk `exec`. The model sees the server's own input schema; the server checks the values. Answers are cut at 60,000 characters; up to 4 pictures are shown to the model; at most 60 tools in a chat. A call counts as a possible file change: a restore point is taken first and later "safe" commands ask again.

## Ignore rules
Merge: built-in (`.git`, `node_modules`, `dist`, `build`, `.venv`, `__pycache__`, `.karigar/runs`), `.gitignore`, `.karigarignore`. `.env*` files are readable only after explicit user approval per read.

## XML fallback format (when nativeTools is false)
Prompt in reference/prompts/xml_tools.md. Tool call looks like:
    <read_file><path>src/a.ts</path></read_file>
The parser must tolerate: surrounding prose, tags split across stream chunks, CDATA-less raw code in <content>, missing closing tag at end of stream (treated as an error with a helpful retry message), only the FIRST tool call per turn is executed.

Parser rules (core/toolcalls/xmlParser.ts):
- The call is read when the reply ends. The parser fails closed: the opening tag must start a line, outside any code fence, and only further tool calls (which are ignored) may follow. So a quoted example is never run, and a model that wraps its real call in a code fence gets nothing run.
- Text after the call (including a fake closing tag inside file content) is an error, never a shortened write.
- A list parameter is written as repeated singular tags (`edits` -> `<edit>`).
- `content`, `search` and `replace` keep their spaces and line breaks (except the break right after the opening tag, and closing-tag indentation that matches the opening tag's); other text is trimmed.
- Code may contain its own closing tag: the real one is the first followed by another parameter or the end of the call.

Both strategies hand on a `tool_call` only when the reply ended in a runnable way, so callers may run every call they receive.

## Notes on the read tools (T10)
- Ignored files are refused by read_file and list_files, not only hidden from listings. This includes a `.env` that `.gitignore` lists. A `.env*` file that is not ignored is read after approval; search_files never opens one.
- Links are listed but never walked or searched.
- read_file refuses files over 10 MB; search_files skips files over 2 MB and stops after 20,000 entries or 10 seconds. A glob with a "/" is counted from the searched folder.
- A regular expression that runs longer than 1 second is stopped.
- Tool output is returned raw. The agent loop wraps it with `wrapToolResult` before the model sees it.
- Roles: `agent`, `developer`, `tester` may use every tool; `planner`, `architect`, `reviewer`, `ask` only read and control tools; other names get none.

## Notes on the write tools (T11)
- Every write: confine, write guard, ignore rules, approval, then a second check that the file did not change, then temp file and rename.
- `sensitive: true` on the approval request means it must never be approved automatically. This covers files that change what runs later, and `.gitignore`, `.karigarignore` and the rules files.
- Line endings, byte order mark and the presence of a final newline are kept. Files that are binary, not UTF-8 or over 10 MB are not changed.
- The whitespace fallback replaces whole lines, ignores differences in spacing and moves the new text to the file's indentation. It refuses when the nesting differs or tabs and spaces would mix, and does not run for searches over 500 lines. The reply tells the model it was used.
- Marks added by the tool-result wrapper are undone in searches that would not match otherwise, and left out of saved text unless the file already has that exact line.

## Notes on execute_command (T12)
- Runs unasked only when all hold: policy says "allow", the user turned on auto-approve, no sensitive file was written in this task, file arguments are inside the workspace and not ignored, and git would not print file contents (`diff` and `show` need `--stat`, `--name-only` or `--name-status`; `log -p` always asks, as does `show` with a name or id), the command has no quotes, and on Windows no `;`.
- The command gets the user's environment without secret-looking names or values, plus guards for Windows program lookup and git's fsmonitor and signature settings and `safe.bareRepository` (needs git 2.38 or newer).
- Timeout: the setting by default; the model may ask for up to 600 seconds (or the setting, if higher).
- Output: secrets and colour codes removed, then the last 8000 characters.
- Commands run through the system shell (`cmd.exe` on Windows, `sh` elsewhere). A program that detaches itself on purpose can outlive the kill. The output panel shows a command's output when it ends. On Windows a command must be one line.
