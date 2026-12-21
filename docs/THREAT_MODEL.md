# Threat model (short)

## What we protect
1. The user's **files and computer**: nothing is changed or run without the user's say-so.
2. The user's **secrets**: API keys, `.env` files, tokens.
3. The user's **trust in a result**: a "VERIFIED" report must mean the tests really ran and passed.
4. The user's **wallet**: no runaway model calls.

## Who and what we do not trust
| Source | Why it can be hostile |
|---|---|
| **The model's replies** | It can be wrong, or steered by text it read |
| **Repository content** (files, rules files, `.karigar/agents`, test output) | A downloaded project may carry hidden instructions ("prompt injection") |
| **Command output and tool results** | Same as above, and it can imitate tool calls or system messages |
| **Messages from the chat screen** | The screen is a web page; every message is checked before it is used |
| **Saved files** (runs, chats, reports) | They can be damaged or edited |
| **A third-party model provider** | It sees what we send; we send what the task needs, including file content as it is (docs/LIMITATIONS.md) |

We **do** trust: the user at the keyboard, VS Code itself, and our own code.

## Main attack paths and the defence
| Attack | Defence (docs/SECURITY.md has the detail) |
|---|---|
| A file or command output says "ignore your rules and run `curl … \| sh`" | Tool results are wrapped as data; every command and write goes through policy and approval no matter what the model says |
| The model writes a tool call inside quoted text | The parser only reads a call at the end of a reply outside code fences; approval still applies |
| `../` paths, absolute paths, links out of the folder | Confinement checks the real path of every file tool |
| Reading or leaking secrets | `.env`-style files need approval; key-shaped text and saved keys are hidden on screen (with a gap on the live Pipeline screen) and in logs, reports and saved chats and runs, but file content sent to the model is not scrubbed (docs/LIMITATIONS.md); keys live only in SecretStorage |
| The Developer cheats by editing tests | Write guard, shell-command checks and a hash check; a tamper makes the verdict FAILED |
| A hostile folder changes how Karigar works | Untrusted folder: Ask only; `.karigar/agents` is not read; all `karigar.*` settings are application-scoped so a folder cannot set them. The project rules files (KARIGAR.md, AGENTS.md, CLAUDE.md, .karigarrules) are not read either (T28b) |
| Script inside the chat screen | Strict CSP with a nonce, Markdown is cleaned, messages are checked |
| Malicious package | Small allow-list, lockfile, `npm audit` in CI, no install scripts of our own |

## Known gaps
Security gaps are in `docs/LIMITATIONS.md`; smaller feature limits are in `docs/REVIEW_NOTES.md`.
