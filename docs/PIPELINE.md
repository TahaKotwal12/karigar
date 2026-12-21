# PIPELINE spec (the signature feature)

## Flow
    Requirement
      -> Planner (read-only): 1 to 8 tasks, each with done_when checks      [HUMAN GATE 1: approve or edit plan]
      -> for each task:
           Architect (read-only)      design: files, interfaces, edge cases, tests to write
           Tester                     writes tests FIRST (can write only test paths)
           Baseline run               Karigar runs tests: expected to fail for the right reason
           Developer                  implements (CANNOT write test paths)
           Independent verify         Karigar runs the test command itself, captures output
              fail -> feedback to Developer (attempt+1)
           Reviewer (read-only)       gets diff + verify output + warnings
              CHANGES_NEEDED -> feedback to Developer (attempt+1)
           task passed
      -> Final verify of the whole suite
      -> Proof report                                                       [HUMAN GATE 2: accept or restore checkpoint]

## Non-negotiable rules
1. Verification is done by Karigar code, never by an agent's claim.
2. Developer write-guard: tool policy blocks writes to test paths (configurable globs). Enforced in code. Attempt to write = tool error + warning event.
3. Tester write-guard: may write only test paths.
4. Reviewer and Architect and Planner: read-only tools (plus read-only git diff).
5. Retry limit per task (default 3). After the limit the run pauses at a gate with a plain explanation; the human decides (retry, edit, skip, stop).
6. Budget cap per run (tokens or money). Hitting it pauses at a gate.
7. Every step is an event in `events.jsonl`; state saved after every step; resume after reload.
8. Checkpoint at start of run, before each Developer attempt, and at run end.
9. If no test command can be found, the pipeline asks the user (never skips verification silently). Option "no automated tests" is allowed but the
   report is then labelled UNVERIFIED in red.

## Test command detection (core/pipeline/verify.ts)
Order: workspace setting `karigar.testCommand` -> package.json `scripts.test` (npm/pnpm/yarn by lockfile) -> pytest if pytest.ini, pyproject with pytest, or tests/ with test_*.py
-> `go test ./...` if go.mod -> `cargo test` if Cargo.toml -> `mvn -q test` or `gradle test` -> ask the user.
All commands pass the command policy; execution through TerminalPort with timeout and output capture.

## Test tamper detection
Hash all test-path files before the Developer step and after. Any change is a warning passed to the Reviewer and shown in the report. The write-guard should prevent it;
the hash check is the second layer (covers commands like `sed -i` on test files).

## Retry feedback format
Feedback to the Developer contains: attempt number, last verify command and the last 6000 characters of output, Reviewer notes if any. Nothing else.

## Statuses
Run: planning, awaiting_plan_approval, running, awaiting_decision, verifying, completed, stopped, failed.
Task: pending, architecting, testing, developing, verifying, reviewing, passed, failed, skipped.

## Proof report (core/pipeline/report.ts)
Markdown and JSON. Sections: Verdict (VERIFIED, PARTIAL, UNVERIFIED, FAILED), Summary in simple words, Requirement, Plan and task table, Per task:
attempts, verify output tail, reviewer verdict; Files changed with line counts; Test results before and after; Warnings (tamper, skipped, budget); Tokens and
cost per role and model; Timeline; Checkpoint ids and how to restore; Full diff (collapsible).

## Role profiles (core/pipeline/roles.ts)
Each role: `{ name, promptFile, tools, writeScope, modelProfileKey, maxIterations }`. Defaults live in code; users can override or add roles via `.karigar/agents/<name>.md`
(front matter for tools/model, body for the prompt). Product prompt templates: reference/prompts/.

## Model profiles
User assigns a model per role in settings (example: strong model for Planner/Architect/Reviewer, cheap or local for Tester/summaries). One default model is used for roles with no assignment.
