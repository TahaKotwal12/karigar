# Launch checklist for v0.1.0

Written 2026-12-10, updated 2026-12-21. Publishing is done by you; Claude does not push or publish.

## Go or no-go

**Today: NO-GO for a public launch.** The automated tests pass, but nobody has used the extension by hand with a real AI service.

| # | Must be done first | Who | Done |
|---|---|---|---|
| 1 | Delete every API key that was pasted into a chat, and make new ones | You | [ ] |
| 2 | Try OpenRouter, Gemini and Ollama by hand ([FREE_TESTING_GUIDE.md](FREE_TESTING_GUIDE.md)) and fill [PROVIDER_STATUS.md](PROVIDER_STATUS.md) | You, with help | [ ] |
| 3 | One Pipeline run with a real model on a small project; save its report in `docs/examples/` | You, with help | [ ] |
| 3b | Click through one Pipeline run yourself: approve a change and a test run, then use Restore and Undo. Screen bugs here were found late (2026-12-10) | You | [ ] |
| 4 | Contact in [SECURITY.md](../SECURITY.md) and [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md): filled (GitHub profile). Also turn on "Private vulnerability reporting" in the repo settings | You | [x] |
| 5 | Create the public GitHub repository, apply [GITHUB_SETUP.md](GITHUB_SETUP.md), push | You | [ ] |
| 6 | Push the tag `v0.1.0-rc1` (a trial, never sent to a store) and see both workflows pass. They have never run | You | [ ] |
| 7 | Create the publisher `TahaKotwal`, and decide how to publish to the Marketplace (its tokens are being retired: [RELEASE_GUIDE.md](RELEASE_GUIDE.md)) | You | [ ] |

Should be done, not blocking: screenshots or a short GIF ([SCREENSHOTS.md](SCREENSHOTS.md)), a look at light and high-contrast themes, one try with a screen reader, one try on macOS or Linux.

Already checked by tests (Windows, VS Code 1.146.0): Ask, Act, undo and a whole Pipeline run against a pretend AI on this computer, including a failed try, a retry and a VERIFIED report; the checkpoint restore; the debug bundle. Those tests answer the questions without clicking the screen; the screen is tested separately in a simulated browser.

## Publish steps

Follow [RELEASE_GUIDE.md](RELEASE_GUIDE.md). In short:

1. `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:integration`.
2. `npm run package`, then try `karigar-0.1.0.vsix` in a clean profile.
3. `git remote add origin https://github.com/TahaKotwal12/karigar.git` and `git push -u origin master`.
4. `git push origin v0.1.0-rc1` (a tag already made on your computer). Wait for the workflows.
5. When everything above is done: `git tag v0.1.0` and `git push origin v0.1.0`. **This publishes** to any store whose token you added.

## Announcement drafts

Do not send these until the go list is done. Do not claim it is better than other tools: it has not been compared with them.

**Top of the GitHub README**

> **Karigar: an AI coding agent for VS Code that proves its work.**
> Bring your own model: a free tier, a paid key or one running on your computer. In Pipeline mode the tests are written first, and Karigar runs them itself, so "done" comes with a report instead of a promise. Open source (Apache-2.0), no account, no telemetry.

**Short post**

> I built Karigar, an open-source AI coding agent for VS Code. Most agents tell you the code works. Karigar has a mode where it writes the tests first, runs them itself and shows you the real result. It works with the model you choose, including free and local ones, and sends nothing anywhere else. It is an early version (0.1.0): try it on a project that is in git, and tell me what breaks.
> https://github.com/TahaKotwal12/karigar

## Known limitations to say out loud

- Early version, tried by one person on Windows.
- The command rules are not a sandbox: an approved command runs with your rights.
- What the model reads from your files is sent to your provider as it is.
- Small or free models often fail multi-step work.
- Undo covers only the newest changes, until a reload.
- The full list: [LIMITATIONS.md](LIMITATIONS.md).

## v0.2 plan

MCP (outside tools, each with an approval), the Plug-ins button and images in chat are already built (see [FEATURES.md](FEATURES.md)). Still planned:

1. **Amazon Bedrock and Google Vertex**, which need signed requests or sign-in.
2. A **browser tool**, so a web page can be checked.
3. A **secret and personal-data shield**, a company **policy file** and a tamper-evident **audit log** (see [ROADMAP.md](ROADMAP.md)).

Before any of these: fix what real users report from v0.1.0.
