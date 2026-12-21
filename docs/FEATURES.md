# Karigar: everything it can do

*Karigar* is the Hindi and Urdu word for a skilled craftsman. This page lists what is built today (version 0.1.0).

**How sure are we?** Every feature below is built and tested with **pretend AI answers and a real VS Code**. Almost none of it has been tried by hand with each real AI service yet. The honest list of weak spots is in [LIMITATIONS.md](LIMITATIONS.md).

## 1. Three ways to work (modes)

| Mode | In one line |
|---|---|
| **Ask** | Answers questions about your code. Cannot change anything. |
| **Act** | One helper edits files and runs commands, asking you first. |
| **Pipeline** | A small team plans, tests, builds and checks the work, then shows proof. |

- Asking for a change while in Ask offers "Switch to Act and send". It never switches by itself.
- In a folder you have not trusted, only Ask works.
- Switch with the bar under the message box, the status bar, or `/ask`, `/act`, `/pipeline`.

## 2. The Pipeline (proof that it works)

Like a workshop with separate jobs: one person plans, one writes the tests, one builds, one checks.

- **Planner** breaks the request into small tasks. You approve the plan.
- **Architect** designs each task.
- **Tester** writes the tests first. Karigar runs them itself and they should fail at first.
- **Developer** writes the code and cannot touch the tests.
- **Karigar runs the tests itself**, so the answer does not rely on the AI's word. It also checks that the tests were not changed.
- **Reviewer** reads the change and can send it back.
- At the end the **whole test suite** runs and you **keep or restore** the changes.
- A **proof report** ends in one verdict: VERIFIED, PARTIAL, UNVERIFIED or FAILED.
- Resume an interrupted run, see earlier runs, stop a run, go back to a checkpoint.
- **Custom agents:** change how a role behaves with files in `.karigar/agents` ([guide](guides/CUSTOM_AGENTS.md)).
- Token and money limits for a run.

## 3. Choose any AI service (providers)

Google Gemini, OpenRouter, Ollama (on your computer), LM Studio (on your computer), OpenAI, Anthropic, Groq, DeepSeek, Mistral, xAI, Together AI, Fireworks, Cerebras, vLLM, Azure OpenAI, and any **custom OpenAI-compatible** address.

- Free options: Gemini free tier, OpenRouter `:free` models, and local Ollama or LM Studio.
- A different model for each role, or one for everything.
- Keys are kept in VS Code's secret storage, never in settings or logs.
- Test the connection, pick a model from the provider's list, retry on slow or busy answers.
- A **demo mode with no key** to try the whole thing.

## 4. Safety and undo

- Every file change shows a **diff** and **asks first**. The card also lists **who else uses** the function or class being changed (from VS Code's code engine), so you can see what a change may break.
- Every command asks first. Dangerous ones (such as `git push`) are refused.
- Reading `.env` and secret files asks. Files outside your folder are refused.
- `.gitignore` and `.karigarignore` are respected.
- **Restore points** in Karigar's own private git folder. Your own git is never touched.
- **Undo last changes** button in Act mode. In very big projects it covers the files Karigar edited.
- Words hidden in files or web text that try to give the AI orders are treated as data, not orders.
- No telemetry. The only network calls go to the AI service or plug-in you set up.

## 5. Big projects

- **Project overview:** folders, kinds of file and key files.
- **Find by name:** where a function or class is defined and where it is used. Karigar wakes up the language engine for you.
- **File outline:** the functions in a file, without reading all of it.
- Works with the language extensions you already have (TypeScript, Java, C and C++, Python, C#, Go, Rust, Kotlin, PHP, Ruby, Swift).
- The AI reads only the lines it needs, so it does not drown in a large project.

## 6. Work from the editor

- Right-click highlighted code: **Ask Karigar About This** or **Fix with Karigar**.
- Karigar reads the **Problems** panel (the red and yellow underlines).
- `@` attaches a file by name.
- Chat commands: `/new`, `/stop`, `/restore`, `/cost`, `/rules`, `/model`, `/help`.
- **Rules files** (`.karigarrules`) give your own instructions for a project ([guide](guides/RULES_FILES.md)).

## 7. Pictures and documents

- The **paperclip** attaches pictures, Word, Excel, PowerPoint, PDF and text files. You can also paste or drop them.
- Karigar can **read** all of those.
- It can **make** Word, Excel and PDF files, after you see the words and approve.
- Pictures need an AI model that can see.

## 8. Plug-in tools (MCP servers)

- A **Plug-ins** button in the panel, a section in Settings, and the commands *Add MCP Server* and *Manage MCP Servers*.
- Ready-made entries: **Figma** (desktop and token), **Context7**, **GitHub**, **Playwright**, **Semgrep**, **Checkmarx One**, plus **your own** address or program.
- Act mode only. Every plug-in call shows what will be sent and asks first. Anything that looks like a key is never sent.

## 9. The panel and settings

- A chat panel in the side bar, with **History**, new chat, stop and a context meter.
- A **Settings page** for providers, models, roles, safety, budget, plug-ins, test command and logging. Export and import your setup (an import can never switch on auto-approve).
- **Microphone button** (opens Windows voice typing) and a **read aloud** button on answers.
- Built with **accessibility** in mind: keyboard use, screen readers, and clear focus.

## 10. When something goes wrong

- Error messages in plain words, each with a next step ([ERRORS.md](ERRORS.md)).
- **Export Debug Bundle:** a file for bug reports, with secrets removed.
- *Open Last Report* and *Demo pipeline* commands.

## 11. Commands (Ctrl+Shift+P)

New Task, Stop, Open Settings, Set API Key, Test Provider Connection, Open Last Report, Switch Mode, Export Debug Bundle, Add MCP Server, Manage MCP Servers, Ask Karigar About This, Fix with Karigar, Demo pipeline.

## 12. Not built yet

- Page preview: open the page Karigar built and send a screenshot back ([ROADMAP.md](ROADMAP.md)).
- Plug-in tools and big-project search in **Pipeline** mode.
- Pictures inside Pipeline runs.
- Only the first folder of a multi-folder workspace is used.
- Trying each real AI service by hand, and a very large real project.
- Not on the VS Code Marketplace yet: install from a `.vsix` file.
