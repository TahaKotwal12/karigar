# Custom agents (`.karigar/agents`)

The Pipeline works with six roles: planner, architect, tester, developer, reviewer, summarizer. A project can change how a role works by adding a small Markdown file to `.karigar/agents/` in the project folder. Think of it as a job card pinned next to the built-in one.

| Role | What it may do by default | Steps |
|---|---|---|
| planner | Read | 15 |
| architect | Read | 15 |
| tester | Read, write test files, run commands | 25 |
| developer | Read, write other files, run commands | 30 |
| reviewer | Read | 15 |
| summarizer | Only give its answer | 4 |

("Steps" is `maxIterations`: the most model replies the role may use.) The tool names are `read_file`, `list_files`, `search_files`, `ask_followup_question`, `attempt_completion` (reading) and `write_file`, `edit_file`, `execute_command` (writing).

## A sample you can copy
[`docs/examples/agents/reviewer.md`](../examples/agents/reviewer.md) is the built-in Reviewer plus one extra security rule. Copy it to `<your project>/.karigar/agents/reviewer.md`, run a Pipeline, and the Reviewer follows it.

## The file
Save this as `.karigar/agents/reviewer.md`:

<!-- role file: reviewer.md -->
```md
---
description: A reviewer that also checks error handling
maxIterations: 12
---
You review the task "{{task_title}}". You never edit files.

Done when:
{{done_when}}

Test result:
{{verify_output}}

The change:
{{diff}}

Also refuse any error that is silently ignored.
Finish with a first line of exactly VERDICT: APPROVE or VERDICT: CHANGES_NEEDED.
```
The part between the two `---` lines is settings; everything below is the role's prompt.

| Setting | Meaning |
|---|---|
| `description` | One line shown to the model about its job (up to 300 characters) |
| `base` | A new role copies the rules of this built-in role (default `reviewer`). A file named like a built-in role (for example `reviewer.md`) changes that role itself |
| `tools` | A shorter list of tool names. It can only remove tools, never add |
| `writeScope` | `none` (or the same as the built-in role). It can never be widened |
| `model` | Accepted but **not used yet**. Give a role its own model in Settings, under **Which model does what** |
| `maxIterations` | The most model replies the role may use (1 to 100) |

The file name is the role name: lower case letters, digits, `-` or `_`, up to 32 characters. `default`, `agent` and `ask` are reserved.

## The safety rule
A role file can only take permissions away. It cannot give the Reviewer a shell, let the Developer write tests, or let the Tester write source code: those limits are checked in code on every tool call, not by the prompt. A file that tries is skipped, and Karigar tells you why in a warning in the run.

## Which prompt blanks exist
Only the ones the built-in roles use: `requirement`, `task_title`, `task_description`, `done_when`, `architect_plan`, `test_command`, `attempt`, `max_attempts`, `feedback`, `verify_output`, `warnings`, `diff`, `verdict`, `task_table`, `retries`, `files_changed`. A blank a role does not receive shows as `(none)`. An unknown blank makes the file be skipped.

If you override a built-in role, keep what the pipeline needs from its answer. The Reviewer must still end with a first line of exactly `VERDICT: APPROVE` or `VERDICT: CHANGES_NEEDED`. Copy the built-in prompt (in `reference/prompts/`) and change a little.

## Limits
- At most 30 files, each up to 32 KB; a prompt up to 16,000 characters.
- Files must be UTF-8 text. Links (symlinks) are skipped.
- Bad files are skipped one by one; the others and the run go on.

## Untrusted folders
VS Code asks whether you trust a folder you open. If you have not trusted it, `.karigar/agents` is **not read at all** (a downloaded project must not be able to change how the team works), Karigar uses the built-in roles, and the Pipeline itself cannot run there. Trust the folder to use custom roles.

## Only overrides are used by the Pipeline today
The Pipeline calls its six roles by name, so a file that overrides one of them (for example `reviewer.md`) changes the run. **The planner is the exception: `planner.md` has no effect yet.** A file with a new name (for example `security.md`) is checked and loaded but nothing calls it yet; see the [roadmap](../ROADMAP.md).
