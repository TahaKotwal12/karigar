# Pipeline guide

The Pipeline is Karigar's team mode. Think of building a wall: one person draws the plan, one writes the checklist, one lays bricks, and someone else measures the wall. The bricklayer never ticks their own checklist.

## Before you start

- Open a folder and **trust** it.
- Set up a [provider](PROVIDER_SETUP.md). A run calls the model many times, so it costs more and takes longer than Act mode.
- Have **git** 2.32 or newer installed, so Karigar can take restore points.
- Best: a project that already has a way to run its tests.

## Running it

1. Press **Pipeline** under the message box.
2. Describe what you want in the box and press **Start pipeline**. Be concrete: "Add a function `slugify` that turns a title into a web address, with tests" beats "improve the code".
3. Approve what it asks. Changing a file or running a command waits for your **Approve**, in the Pipeline view. Watch for these: there is no pop-up when the view is hidden.

## The team

| Role | Does | May change |
|---|---|---|
| Planner | Splits your request into 1 to 8 tasks, each with "done when" checks | Nothing |
| Architect | Designs one task: files, interfaces, edge cases, tests to write | Nothing |
| Tester | Writes the tests first | Test files only |
| Developer | Writes the code | Everything except test files |
| Reviewer | Reads the change and the test output; approves or asks for changes | Nothing |
| Summarizer | Explains the result in simple words | Nothing |

For each task: Architect, Tester, a first test run (the new tests should fail, because the code is not written yet), Developer, Karigar's own test run, Reviewer. If the tests fail or the Reviewer wants changes, the Developer gets the output and tries again: 3 times in total, counting the first (`maxRetriesPerTask` in `karigar.budget`; keep it at 1 or more).

## Where it stops and asks you

| Screen says | Your choices |
|---|---|
| **Check the plan** | Click a task to open it and edit, reorder or remove it; add tasks; then approve, or cancel |
| **Task … did not pass** | Retry, edit the task, skip it, or stop |
| **The spending limit was reached** | Continue (the limit is lifted for the rest of this run) or stop |
| **How are the tests run?** | Type the command, carry on without tests (the result will be UNVERIFIED), or stop |
| **The run is done: keep the changes?** | Accept, or restore your files to how they were |

## How Karigar finds your test command

In this order: the `karigar.testCommand` setting; the `test` script in `package.json` (with npm, pnpm or yarn according to your lock file); `pytest` for Python projects; `go test ./...`, `cargo test`, `mvn -q test` or `gradle test` according to the files present. Otherwise it uses the Planner's suggestion or asks you. The command still goes through the command check and your approval.

## Which files count as tests

The Tester may write only these, and the Developer may not touch them. They come from `testPathGlobs` in `karigar.safety` (a "glob" is a file name pattern):

`**/test/**`, `**/tests/**`, `**/__tests__/**`, `**/*.test.*`, `**/*.spec.*`, `**/test_*.py`, `**/*_test.go`, `**/conftest.py`, `**/spec/**`, `**/*_spec.rb`

If your tests live somewhere else, add the pattern before you run, or the Tester cannot write them. Karigar also compares the test files and test settings before and after the Developer works: a change it sees, even one made by a command, is a warning and makes the verdict FAILED. The comparison has limits: it skips links and folders such as `node_modules`, and compares very large files by size only.

## The report

The report is written **after** you answer "keep the changes?". To decide that, look at the test results on screen and at the changed files (your editor's source control view helps).

Open the **Report** tab, or run `Karigar: Open Last Report`.

| Verdict | Meaning |
|---|---|
| **VERIFIED** | Every task passed and Karigar's final test run of the whole project passed |
| **PARTIAL** | You skipped some tasks; the rest passed, and so did the final run |
| **UNVERIFIED** | No automated tests ran. Nothing is proven |
| **FAILED** | A check failed, test files were changed, or the run did not finish |

VERIFIED means **your tests passed**. It is only as good as the tests: read the diff and the tests the Tester wrote.

The report also holds the plan, each task's attempts and test output, files changed, warnings, tokens and cost, and the full diff.

## Stopping, resuming and going back

- **Stop run** ends it. A stopped run cannot be resumed.
- **Closing or reloading VS Code pauses a run.** Press **Resume this run**, or find it under **Earlier runs**. The same works after a crash. The step that was running starts again, and a run waiting for **Accept** runs the final check again.
- **Go back** (shown when a run has ended) lists restore points. **Restore** puts your files back as they were then, including over your own later edits. It asks you first, and again before it deletes a file. It is shown for the run on screen, until VS Code is reloaded. Files ignored by git or `.karigarignore`, `.env` files and nested git folders are not in restore points, and very large projects have none.

## Keeping cost down

- Set a token or money limit under **Budget** in Settings. Money limits only work for models whose price Karigar knows.
- Give cheaper models to the simpler roles, under **Which model does what**.
- Ask for small things. One clear feature per run works best.

## Changing how a role behaves

See [custom agents](CUSTOM_AGENTS.md).
