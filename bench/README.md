# Bench: how well does Karigar solve small tasks?

Each task in `tasks/` is a tiny project, a request, and **hidden tests** that are not given to the model. A task passes when the test command succeeds **and** reports at least the expected number of passing tests.

## Try the harness (free, no model)
    npm run bench -- --fake

## Run a real model
    npm run bench -- --provider ollama --model qwen3:8b
    npm run bench -- --provider ollama --model qwen3:8b --mode pipeline
    npm run bench -- --provider groq --model openai/gpt-oss-20b --task ts-off-by-one

A provider that needs a key reads it from the `KARIGAR_BENCH_API_KEY` environment variable. Never put a key on the command line or in a file here.

`--tools native` asks the model to use tools its own way; `--tools xml` has it write them as text. Left out (`auto`), Karigar decides as the extension does: it reads the provider's model list and uses native tools when the list says the model has them. Ollama's list does not say, so there `auto` means `xml`. Each result records which was used. Up to Karigar version 29e69c4, `auto` meant `xml` for OpenRouter, with a 32,000 token context; the list may now give a larger one.

Needs Python 3 on the `PATH` for Python tasks and Node 22.6 or newer for TypeScript tasks. Options: `--task id`, `--base-url URL`, `--out folder`, `--keep` (leave the temp folder to look at).

## Two modes
- `--mode act` (default): one agent does the task.
- `--mode pipeline`: the whole team (planner, architect, tester, developer, reviewer). Nobody answers questions, so the plan and the result are accepted automatically and a task that fails all its retries stops the run. The table also shows **Retries** and **Tamper warnings**. Needs git 2.32 or newer (it refuses to start without it). It gets four times the task's `maxMinutes`; either mode shows `timed out` when it runs out. Token counts leave out the final summary, but Seconds includes it. With `--keep`, the run folder (report, event log) is kept too. One model plays every role.

"Tests changed" lists the task's own test files that differ at the end. In pipeline mode the Tester may add to them on purpose; they are put back before scoring either way.

## Safety: read this before using a real model
The harness writes each task into a new temp folder. Karigar's file tools can only change that folder, and the only command that may be run is the task's test command. **But that command runs code the model wrote, as you, with no sandbox.** Such code could do anything you can, including:
- read your API key (it is not passed to commands, but code running as you can still dig it out): **use a throwaway free-tier key**;
- find this repository and read the hidden tests and solutions;
- fake a pass, for example by shipping its own `unittest.py` or printing a made-up test summary.

Use models you trust, or run the bench in a virtual machine.

## Writing a task
One JSON file named after its `id`: `title`, `language` (`typescript` or `python`), `prompt`, `files`, `testCommand` (must also pick up the hidden test files), `testCount` (tests that must pass: yours plus the hidden ones), `maxMinutes`, `hiddenTests`, `solution` (used only by `--fake`). Keep the hidden tests in one file, say in the prompt everything they check, and run `npm run bench -- --page` after adding a task. The tests check that every task fails untouched and passes with its solution.

## Before and after
Each result records the Karigar commit it measured. To compare a prompt change: commit, run, change the prompt, commit, run again, with the same model and tasks. A version ending in `+changes` had uncommitted changes, so it cannot be told apart from another such run.

## Using Ollama
Ollama may give a model a small memory for the conversation and silently drop the start of a long request, which makes any model look bad. Set the context length to at least 32k (Ollama app, Settings; without the app, start the server with `OLLAMA_CONTEXT_LENGTH=32768`), then check the CONTEXT column of `ollama ps` while a run is going.

## Results
`results/*.json` (fake runs end in `.local.json` and are not committed). The score is taken after the task's own test files are put back and tests the model added are removed.

[docs/BENCH_RESULTS.md](../docs/BENCH_RESULTS.md) is built from these files. A real run rewrites it; `npm run bench -- --page` rewrites it without running anything (do this after deleting a result file). A run with `--out` is not on the page. A broken result file stops the next real run before it starts. Commit the result files and the page together, or the tests fail.
