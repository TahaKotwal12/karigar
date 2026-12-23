# Provider status: what was really tried

Honest record of testing by hand with real AI services. **not tested** means nobody ran it; it does not mean it fails. All automated tests use fake providers.

## In the extension (T35)

| Step | Ollama | OpenRouter (free) | Gemini (free tier) |
|---|---|---|---|
| Model | not tested | `openrouter/free` (Ask, Act), `meta/muse-ember-1.1:free` (Pipeline) | `gemini-4-hydrogen` |
| Date tested | not tested | 2026-12-10 | 2026-12-11 |
| First run (welcome card) | not tested | not tested | not tested |
| Test connection | not tested | not tested | not tested |
| Ask question (streaming) | not tested | passed | passed |
| Act edit (approval, then the file changes) | not tested | passed, and Undo put the file back | passed |
| Pipeline on bench task `ts-add-feature` | not tested | passed: report VERIFIED, 9m 12s, 150k tokens | not tested |
| Hidden tests after the Pipeline run | not tested | passed: 5 of 5 | not tested |

OpenRouter was tried by the owner in their everyday VS Code profile, not a clean one. "First run" and "Test connection" stay "not tested" because no result was reported for those buttons.

No other provider has been tried in the extension. LM Studio, OpenAI, Anthropic, Groq, DeepSeek, Mistral, xAI, Together AI, Fireworks, Cerebras, vLLM, Azure OpenAI and custom servers are **not tested**.

## Benchmark runs without the VS Code screen

These ran the same engine from a terminal in Act mode. They are not a test of the extension. Details: [BENCH_RESULTS.md](BENCH_RESULTS.md).

| Date | Provider and model | Result |
|---|---|---|
| 2026-12-10 | OpenRouter, `meta/muse-ember-1.1:free`, native tools | 10 of 10 tasks, twice |
| 2026-12-10 | OpenRouter, `meta/muse-ember-1.1:free`, XML tools | 7 of 10 tasks |
| 2026-12-10 | OpenRouter, `openrouter/free` | 5 of 10 tasks |
| 2026-12-10 | Ollama, `qwen3-coder:latest` | 0 of 1: timed out after 5 minutes |

On 2026-12-24 a free Gemini key was used the same way, in Act **and** Pipeline mode, with Karigar 0.1.0. The result files were not kept, so these runs are not on the results page. "To-do app" was a one-off task: a web server with sign-up, login and a private list per user, scored by 6 hidden tests.

| Model | Mode | Result |
|---|---|---|
| `gemini-3.1-flash-lite` | Act | 10 of 10 bench tasks (one run ended early on a request limit after its work was right), and the to-do app 2 of 2 times |
| `gemini-3.5-flash-lite` | Act | `ts-add-feature` passed |
| `gemini-3.5-flash-lite` | Pipeline | `ts-add-feature` and the to-do app: both VERIFIED, about 4 minutes and 60 requests each |
| `gemini-3.8-flash` | Act | 1 of 2, then stopped by the free limit of 20 requests a day |
| `gemini-4-hydrogen` | Act | 1 of 1 |
| `gemini-4-hydrogen` | Pipeline | did not finish: the free daily limit was used up |

Passing tests did not mean safe code: one Act to-do app stored passwords with plain SHA-256, which no test looked for.
