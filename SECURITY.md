# Security policy

Karigar is a coding agent that can edit files and run commands, so we take security reports seriously.

## Reporting a vulnerability (private, please)
Do **not** open a public issue for a security problem.

1. Use GitHub's **"Report a vulnerability"** button on the Security tab of this repository (private vulnerability reporting).
2. If that is not available, message the maintainer, Taha Kotwal, on GitHub: https://github.com/TahaKotwal12 (ask for a private way to send the details; do not post them in public).

Please include: what you found, the steps to repeat it, the Karigar version, your VS Code version and your operating system. Do not include real API keys or private code; use a small example.

What to expect: we confirm we got your report within 7 days, tell you what we found within 30 days, and credit you in the fix notes if you want. We ask you to keep the details private until a fix is released.

## What counts
Examples that count: a way to make Karigar run a command or change a file without the user's approval; a way out of the workspace folder; a way to read or leak an API key or other secret; a way for a repository or a model reply to change Karigar's own rules; script running inside the chat view. Problems that need an already-compromised computer, or that only happen after the user approves a dangerous action, are usually not security bugs, but tell us anyway if unsure.

## Supported versions
Karigar is pre-release (0.x). Only the latest release gets security fixes.

| Version | Supported |
|---|---|
| latest 0.x release | Yes |
| older releases | No |

## What Karigar does for your safety
See `docs/SECURITY.md` (what we promise and how it is tested), `docs/THREAT_MODEL.md` (what we defend against) and `docs/DEPENDENCIES.md` (what we depend on). In short: no telemetry, keys only in VS Code SecretStorage, commands and writes need approval, nothing outside the workspace, and an untrusted folder is Ask-only.
