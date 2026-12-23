# Changelog

## 0.1.2

- The Marketplace page lists Karigar under AI and Chat, no longer under Testing.

## 0.1.1

Fixes found by running Karigar with a real free Gemini key.

- The suggested Gemini model is now a `flash-lite` one. The old suggestion allowed only 20 free requests a day.
- When a request limit makes Karigar wait, it says so and for how long, in the chat and in the Pipeline view.
- It no longer gives up at once when a provider says "try again in 0 seconds".
- When the limit of the whole day is used up, it says that in plain words and does not keep trying.
- The proof report names what stopped a run, such as a used-up limit.
- The AI is told to store passwords with a slow password hash, and the Reviewer to look for weak ones.

## 0.1.0

The first version. **It has not been tried by hand with a real AI service yet**: see [docs/PROVIDER_STATUS.md](docs/PROVIDER_STATUS.md).

### What it does

- **Ask** mode reads your project and answers. **Act** mode changes files and runs commands after you approve. **Pipeline** mode plans, writes tests first, writes code, runs your tests itself and gives a proof report with a verdict decided by code.
- Works with the provider you choose: hosted services with your own key, or a model on your own computer. No Karigar server, no account, no telemetry.
- Restore points before changes, **Undo last changes** in Act mode, and **Restore** after a pipeline run.
- A settings page, saved chats, `@file` mentions, slash commands, project rules files and your own role prompts.
- A meter for the context window and the tokens used.
- One paperclip for pictures, Word, Excel, PowerPoint, PDF and text files.
- A speaker button reads the last reply aloud with a voice on your computer.
- A microphone button opens Windows voice typing, so you can speak your request.
- Reads Word, Excel, PowerPoint and PDF files in your project, and makes Word, Excel and PDF files after you approve.
- In Ask mode, a request that needs changes offers to switch to Act.
- Big projects: Undo still works for the files Karigar edits.
- A file-change approval lists who else uses the function or class being changed.
- Big projects: project overview, find a function or class by name with its uses, and file outlines. Finding by name works without opening a code file first.
- Right-click highlighted code to ask about it or fix it, and Karigar can read the Problems panel.
- Plug-in tools (MCP servers) in Act mode: ready-made entries (Figma, Context7, GitHub, Playwright, Semgrep, Checkmarx One) and your own; every call asks first. A Plug-ins button in the panel and a section on the settings page.

### Safety

- API keys are kept in VS Code's secret storage and hidden from logs and saved chats.
- A folder you have not trusted gets Ask mode only.
- Dangerous commands are refused; other commands ask, unless you allow read-only ones to run by themselves. This is not a sandbox.

### Known limits

Read [docs/LIMITATIONS.md](docs/LIMITATIONS.md) before you use it on code that matters.
