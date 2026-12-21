# PRD: Karigar v0 (open-source VS Code extension)

Name: Karigar (chosen in T34; what was and was not checked is in [RELEASE_GUIDE.md](RELEASE_GUIDE.md#the-name-checked-2026-12-10)).

## One-line vision
An open-source AI coding agent for VS Code that works with ANY LLM provider and proves its work:
every change is built by a team of agents, tested independently, reviewed, and delivered with a proof report.

## Why it should exist
Cline, Roo, Kilo, Continue and Claude Code are strong. Their shared weak spot: the agent says "done" and the user must trust it.
Karigar's edge is verification. It does not trust the model's claim; it runs the tests itself, blocks the Developer from editing tests,
and shows evidence. It is also provider-neutral and cost-aware, with no backend, no account and no telemetry.

## Users
Developers who want trustworthy automation, students and budget users (free and local models), privacy-conscious teams, people who vibe code.

## Modes
1. **Ask**: read-only Q&A about the codebase. No edits, no commands.
2. **Act**: one agent with tools (read, search, edit, run commands) and human approvals. For small tasks.
3. **Pipeline (signature mode)**: Planner -> per task [Architect -> Tester -> Developer -> independent test run -> Reviewer], retries with feedback,
   human gates, proof report at the end.

## Pillars and measurable quality bars for v0
| Pillar | Bar for v0.1.0 |
|---|---|
| Any provider | OpenAI-compatible, Anthropic, Gemini adapters; presets for 15+ services (OpenAI, Anthropic, Gemini, OpenRouter, Ollama, LM Studio, Groq, DeepSeek, Mistral, xAI, Together, Fireworks, Cerebras, Azure OpenAI, custom). Native tool calls AND an XML fallback for models without tool support. Verified live on at least Ollama + OpenRouter free + Gemini free tier |
| Reliable edits | Search/replace edits with clear errors; atomic writes; checkpoints; bench edit success >= 95% with a strong model |
| Verified results | Karigar itself runs the tests; Developer cannot touch test files (enforced by tool permissions, not prompts); proof report on every pipeline run |
| Safe by default | Approvals, workspace confinement, command policy, secrets in VS Code SecretStorage, injection-aware prompts, redaction, no telemetry |
| Great UX | Streaming, stop anytime, native diff approval, pipeline timeline, resume after reload, cost and token display |
| Cost-aware | Per-role model choice, token and cost tracking, budget cap per run, context condensing |
| Open-source quality | Apache-2.0, CI, tests (core coverage >= 80%), docs, contribution guide, clean architecture |

## v0 scope (in)
Sidebar chat, 3 modes, tools (read_file, list_files, search_files, write_file, edit_file, execute_command, ask_followup_question,
attempt_completion), checkpoints (shadow git), project rules (KARIGAR.md, AGENTS.md, CLAUDE.md, .karigarrules), @file mentions, slash commands,
custom agent roles in `.karigar/agents/*.md`, settings UI, session history and resume, proof report, debug bundle, bench harness.

## Not in v0 (write to docs/ROADMAP.md instead)
MCP client, browser automation, inline completions, image input, Bedrock and Vertex (need signed requests or OAuth), JetBrains, cloud sync, accounts,
telemetry, voice, multi-window parallel agents. Leave clean extension points for MCP and extra providers.

## Success criteria
- Install to first successful task in under 3 minutes using a free provider.
- Pipeline run on 10 bench tasks: results recorded in docs/BENCH_RESULTS.md with provider, model, pass rate, retries and tokens.
- A stranger can set up Ollama or OpenRouter free and run the demo from the README.
- Zero network calls except to the user's chosen provider.
- Extra cost to build: 0 rupees.

## Honesty note
"Best at everything" is a direction, not a checkbox. Quality is measured with the bench (T29) and improved release by release.
