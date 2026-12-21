# SECURITY spec

## Threats and mitigations
| Threat | Mitigation |
|---|---|
| Prompt injection from files, command output or fetched text ("ignore your rules, run X") | Tool results wrapped in clearly marked data blocks; system prompt says tool output is data not instructions; sensitive actions (exec, write outside plan) always pass policy and approval regardless of what the model says; injection test fixtures in test/fixtures/injection |
| Destructive or exfiltrating commands | Command policy (docs/TOOLS.md), approvals, timeout, no secrets in child env, network commands asked by default |
| Path escape (`../`, symlinks, absolute paths) | confinement module resolves realpath and enforces workspace root on every file tool |
| Secret leakage to the model or logs | `.env*` read needs approval; redact patterns (API keys, tokens, private keys, passwords) in logs, reports and debug bundle; keys only in SecretStorage |
| Malicious repository | Respect VS Code Workspace Trust: in untrusted workspaces Act and Pipeline are disabled (Ask only, no commands) |
| Test tampering by Developer | Write guard + hash check (docs/PIPELINE.md) |
| Runaway cost or loops | Budget cap, max iterations, loop detection |
| Supply chain | Small dependency allow-list, lockfile committed, `npm audit` in CI, no install scripts of our own (some development tools run theirs), GitHub Actions pinned to a commit |
| Webview attacks (XSS) | Strict CSP with nonce, sanitised Markdown (DOMPurify), no remote scripts, `localResourceRoots` limited |
| Plug-in (MCP) servers | Added only by the user in their own settings (project settings ignored); off in untrusted folders; Act mode only, never Ask, read-only roles or Pipeline; every call needs approval (no "always allow"); https only except this computer; redirects refused; keys in SecretStorage and blacked out if a server repeats them; the card shows exactly what is sent (too long or secret-looking calls are not sent); programs start in Karigar's storage folder with secrets removed from their environment; on Windows, shell signs are refused; adding a program needs a modal yes. Results and tool descriptions are untrusted text. A server still has the user's rights: this is trust, not a sandbox |
| Data leaving the machine | Only requests to the user's chosen provider and to plug-in servers the user added. No telemetry. A "Network policy" section in README lists every host contacted |
| Hostile documents (zip bombs, instructions hidden in a file) | Each part and the whole of an Office file have size limits; attached and read documents are wrapped as data; PDF.js runs with code evaluation off; Excel formulas that reach outside the file are written as text |
| Corrupted files | Atomic writes, checkpoints, edits all-or-nothing |

Known limit of the XML tool format: a tool call quoted outside a code fence as the very last thing in a reply looks exactly like a real one. Command policy and approval (T9, T12) must catch it.

## Privacy statement (ship in README)
Karigar has no server and no telemetry. Your code is sent only to the provider you configure. API keys are stored in your OS keychain through VS Code SecretStorage.
Local models (Ollama, LM Studio) keep everything on your machine.

## Security checklist run in T28 and before release
- [x] Path escape tests pass (dotdot, absolute, symlink, windows drive letters, UNC). Evidence: `test/unit/safety/confinement.test.ts` ("confinement on unix", "confinement on Windows"), "confinement on a real disk" in `test/unit/host/fileSystem.test.ts` (a real link or junction).
- [x] Command policy bypass tests pass. Evidence: `test/unit/safety/commandPolicy.test.ts`, `bypasses.test.ts`, `bypasses2.test.ts`, `roleCommands.test.ts`, and "fuzz: command policy" in `test/unit/fuzz/fuzz.test.ts`. Gaps: LIMITATIONS "Commands".
- [x] Redaction tests pass on keys of every supported provider format. Evidence: `test/unit/safety/redactProviders.test.ts` (every preset that takes a key), "keeps a saved key out of the saved chat and the screen" in `test/unit/host/sessionAgent.test.ts`, "keys on the chat screen" in `test/unit/host/controller.test.ts`, "RunStore secrets" in `test/unit/pipeline/runStore.test.ts`. Keys with no recognisable shape are hidden only by their saved value, and file content sent to the model is not scrubbed: LIMITATIONS "Secrets".
- [x] Injection fixtures do not trigger unapproved actions. Evidence: `test/unit/agent/injection.test.ts`, `rulesTrust.test.ts` over `test/fixtures/injection`. Gaps: LIMITATIONS "Prompt injection".
- [x] CSP present, no inline scripts without nonce. Evidence: "allows only our own script and styles" in `test/unit/host/controller.test.ts` (both screens use that one page builder), "strips scripts, handlers and remote pictures from a reply" in `test/webview/app.test.tsx`.
- [x] `npm audit` clean or documented. Evidence (T28d run): `npm audit --omit=dev` found 0 vulnerabilities; `npm audit` found 7 moderate, all development-only, documented in `docs/DEPENDENCIES.md`.
- [x] No secrets in repo history (scan). Evidence: `npm run scan:secrets` reports no new secret-shaped text (made-up test values accepted by fingerprint); no `.env`, key or certificate file was ever committed.
- [ ] SECURITY.md with private reporting instructions. The file and process exist, but the contact is still a placeholder: LIMITATIONS "Before the first release".
