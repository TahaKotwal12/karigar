# Karigar

An AI coding agent for VS Code that works with the AI provider **you** choose, and **proves its work**.

Status: early (version 0.1.1). Free on the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=TahaKotwal.karigar).

## What is Karigar?

*Karigar* is the Hindi and Urdu word for a skilled craftsman: someone who builds with their own hands and stands behind the work.

You describe a change; Karigar makes it in your project. Most agents then tell you it works. Karigar has a **Pipeline** mode where a small team of AI roles plans the work, writes the tests first, writes the code, and then **Karigar itself runs your tests** and shows you the real result. Think of a student who does not mark their own exam.

Why use it:

- **Any provider.** Free hosted tiers, a model on your own computer, or a paid API with your own key.
- **You approve.** File changes and commands wait for your click (unless you switch that off).
- **Proof, not promises.** Every pipeline run ends with a report and a verdict made by code, not by the model.
- **Private.** No Karigar server, no account, no telemetry.

## Install

You need **VS Code 1.146.0 or newer**. Install **git** too (2.32 or newer): Karigar uses it to take restore points.

In VS Code open the **Extensions** view (`Ctrl+Shift+X`, on a Mac `Cmd+Shift+X`), search for **Karigar** and press **Install**. It is also on the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=TahaKotwal.karigar).

Or from a terminal: `code --install-extension TahaKotwal.karigar`

Reload VS Code if it asks. A **Karigar** icon appears in the Activity Bar (the strip of icons at the side). Click it to open the chat.

### Or build it yourself

You need [Node.js](https://nodejs.org) 22.22.2 or newer and the project's source (clone or download it). In a terminal inside the project folder:

```
npm ci
npm run package
```

This writes `karigar-0.1.1.vsix` (the install file of a VS Code extension) into the project folder. In the **Extensions** view open the `…` menu, choose **Install from VSIX…** and pick it, or run `code --install-extension karigar-0.1.1.vsix`.

## Try the demo (60 seconds, no key)

The demo is a **script**, not an AI: it shows how Karigar asks before it touches anything. Nothing is sent anywhere.

1. Make a new empty folder and open it (**File > Open Folder**). If VS Code asks whether you trust it, say yes.
2. Open VS Code settings (`Ctrl+,`, Mac `Cmd+,`), search for `karigar.demoMode` and tick it.
3. Click the **Karigar** icon. A welcome card may be showing; ignore it. In the box at the bottom type `show me` and press **Enter**.
4. Karigar lists your files, then shows a card asking to write `karigar-demo.ts`. Press **Approve**.
5. A second card asks to run `git status`. Press **Approve**.
6. You see **Demo finished**, and `karigar-demo.ts` is in your folder.

(`git status` reports an error in a folder that is not a git project. That is fine for the demo.)

**When you are done, untick `karigar.demoMode` and press New chat.** A chat keeps the model it started with, so without **New chat** you would still get the script.

## Quick start with a free provider

Pick one. Free tiers and model names change; check the provider's own page. Details for all providers are in the [provider setup guide](docs/guides/PROVIDER_SETUP.md).

**Hosted, nothing to install (Google Gemini free tier):**

1. Create a key at `https://aistudio.google.com/apikey`.
2. In the Karigar welcome card press **Google Gemini**, keep the model name or type another, paste the key, press **Save and test**. Keep a `flash-lite` model on the free tier: a bigger model may allow only 20 requests a day, and one small task needs about 5 to 10.
3. When it says it works, press **Explain this project**, or type your own request.

**On your own computer (Ollama, no key):**

1. Install [Ollama](https://ollama.com), start it, and download a model: `ollama pull qwen3:8b` (several gigabytes).
2. In the welcome card press **Ollama (on this computer)**, then **Save and test**.

Small local models are much weaker than hosted ones at editing code. If you skipped the welcome card, press the **Settings** button (the sliders icon at the top of the Karigar chat) to add a provider.

Never paste a key into the chat. Keys go only into the key box.

## Modes

Choose with the switch under the message box, the **Karigar** item in the status bar, or `/ask`, `/act`, `/pipeline`.

| Mode | What it does | Can change files? |
|---|---|---|
| **Ask** | Answers questions about your code | No |
| **Act** | One agent that edits files and runs commands | Yes, with your approval |
| **Pipeline** | A team plans, tests, builds and checks, then shows proof | Yes, with your approval |

If you ask for a change while in Ask, Karigar offers **Switch to Act and send** first. It never switches on its own.

In a folder you have **not trusted**, only Ask works.

### Chat commands

Type these in the chat box. `@` attaches a file.

| Command | Does |
|---|---|
| `/ask`, `/act`, `/pipeline` | Switch mode |
| `/new` | Start a new chat |
| `/stop` | Stop the chat's work (a pipeline run has its own **Stop run** button) |
| `/restore` | Go to the Pipeline view to put files back |
| `/cost` | Tokens and money used in this chat |
| `/rules` | The project rules in use ([guide](docs/guides/RULES_FILES.md)) |
| `/model` | Which model answers |
| `/help` | List these commands |

## Ask from the editor
Highlight some code, right-click and pick **Ask Karigar About This** (the code goes into the message box; type your question) or **Fix with Karigar** (it switches to Act mode and sends the code with the errors VS Code shows on those lines; changes still need your approval). In chat, Karigar can also read the **Problems** panel by itself. VS Code often reports problems only for open files.

## Big projects
Karigar does not load your whole project into the AI. It looks around the way you would: a **project overview** (folders and key files), **find by name** (where a function is defined and used) and a **file outline**, then reads only the lines it needs. These use the code engine VS Code already has, so install the usual extension for your language (Java, Python, C++); without one Karigar falls back to text search.

## Pictures and documents
Press the paperclip (or paste, or drop with Shift held) to attach a screenshot, Word, Excel, PowerPoint, PDF or text file, then say what to do with it. Ask Karigar to "make a Word report" or "put this in an Excel sheet" in Act mode: you see the words and approve before the file is saved. Pictures need a model that can see them. See [Limitations](docs/LIMITATIONS.md).

## Plug-in tools (MCP servers)

An MCP server is a plug-in that gives Karigar more tools, such as reading a Figma design. Press the **Plug-ins** button at the top of the Karigar panel (or **Add a server** on the Settings page, or run `Karigar: Add MCP Server`) and pick a ready-made entry (Figma, Context7, GitHub, Playwright, Semgrep, Checkmarx One) or a custom address or program. Then start a **new chat in Act mode** and ask, for example, "build this Figma design as a web page" with the design's link.

- Karigar asks you before **every** plug-in tool call and shows what will be sent. Something that looks like a key or password, or too long to show, is not sent.
- Each new Act chat connects to the servers that are on (with their keys) to read their list of tools, before any question to you.
- Keys are kept in VS Code's secret storage, not in settings.
- Servers come only from your own settings, never from a project, and do not run in an untrusted folder. Pipeline mode does not use them.
- A server is someone else's program: add only ones you trust. Some need a paid account (Checkmarx One) or a paid seat (Figma desktop).
- Run `Karigar: Manage MCP Servers` to test, turn off or remove one.

## How the pipeline works

```mermaid
flowchart TD
    A[Your requirement] --> B[Planner: small tasks]
    B --> C{You approve the plan}
    C --> D[Architect: design one task]
    D --> E[Tester: writes tests first]
    E --> F[Karigar runs the tests: they should fail]
    F --> G[Developer: writes the code, cannot touch tests]
    G --> H[Karigar runs the tests itself]
    H -- fail --> G
    H -- pass --> I[Reviewer: reads the change]
    I -- changes needed --> G
    I -- approved --> J{More tasks?}
    J -- yes --> D
    J -- no --> K[Karigar runs the whole test suite]
    K --> L{You keep or restore}
    L --> M[Proof report]
```

The report ends in one of four verdicts: **VERIFIED**, **PARTIAL**, **UNVERIFIED** (no tests were run) or **FAILED**. The [pipeline guide](docs/guides/PIPELINE_GUIDE.md) walks through a run. You can change how a role behaves with [custom agents](docs/guides/CUSTOM_AGENTS.md).

A pipeline run calls the model many times: it costs more and takes longer than Act. Use it for work worth proving.

## Providers

| Provider | Free option? | Needs a key? | Address Karigar contacts |
|---|---|---|---|
| Google Gemini | Free tier | Yes | `generativelanguage.googleapis.com` |
| OpenRouter | `:free` models | Yes | `openrouter.ai` |
| Ollama (on this computer) | Yes, local | No | `localhost:11434` |
| LM Studio (on this computer) | Yes, local | No | `localhost:1234` |
| OpenAI | | Yes | `api.openai.com` |
| Anthropic | | Yes | `api.anthropic.com` |
| Groq | | Yes | `api.groq.com` |
| DeepSeek | | Yes | `api.deepseek.com` |
| Mistral | | Yes | `api.mistral.ai` |
| xAI | | Yes | `api.x.ai` |
| Together AI | | Yes | `api.together.ai` |
| Fireworks | | Yes | `api.fireworks.ai` |
| Cerebras | | Yes | `api.cerebras.ai` |
| vLLM (your own server) | Your own server | No | `localhost:8000` |
| Azure OpenAI | | Yes | `YOUR-RESOURCE-NAME.openai.azure.com` |
| Custom (OpenAI-compatible) | Depends | Optional | The address you type |

"Free option" is what Karigar's presets mark as free. Some other services may offer free allowances too. **These presets are tested against recorded-style fake answers, not against each live service** (see [limitations](docs/LIMITATIONS.md)).

## Privacy and network policy
- The microphone button opens Windows voice typing. Windows, not Karigar, sends your voice to Microsoft to turn it into text.


Karigar has no server and no telemetry. Your code is sent only to the provider you configure, and to plug-in servers you add yourself when you approve a call. API keys are stored in your operating system's keychain through VS Code SecretStorage. Local models (Ollama, LM Studio) keep everything on your machine.

**What Karigar connects to:** only the address of the provider you set up (the table above), to send your messages, to read its list of models and to test the connection. It refuses to follow a redirect, so a key cannot be passed to another host. Demo mode connects to nothing.

**What is sent:** your messages, the instructions Karigar gives the model (these name your operating system, shell, today's date and the full path of your project folder, which often contains your account name), your project rules files, and whatever files and command output the agent reads while working. File content is **not** scrubbed of secrets: do not let Karigar read a file with a key in it. Add such files to a `.karigarignore` file. That keeps Karigar's own file tools and restore points away from them, but a command you approve can still read them, and its output goes to the model.

**Plug-in servers you add** are the one exception: each is contacted, with its key, when an Act chat starts, and is sent what you approve on a tool call card. A server that is a program on your computer (some are downloaded by `npx` when first run) can reach the network by itself.

**What can still use the network:** a command **you approve** runs with your own rights and can do what it likes, including going online. VS Code itself has its own network and telemetry settings.

**What stays on your computer:** chats, pipeline runs, reports and restore points are saved in VS Code's storage folder for Karigar.

## Safety

| Action | Default |
|---|---|
| Read ordinary files in your folder | Goes ahead |
| Read `.env` files | Asks |
| Write or edit a file | Asks, with a diff and a list of who else uses the function being changed |
| Run a command | Asks. Dangerous ones (such as `git push` or running a downloaded script) are refused |
| Anything outside your project folder | Refused for Karigar's file tools |

- Before changing files Karigar takes a **restore point** in its own private git folder. Your own `.git` is never touched. Restore points **do not include** files ignored by `.gitignore` or `.karigarignore`, `.env` files or folders with their own git, and they switch off in very large projects (over 20,000 files or 500 MB). There, Act mode keeps a copy of each file Karigar edits, so **Undo last changes** still works for those, though not for what commands change (and Pipeline has no restore point). In Act mode, **Undo last changes** (above the message box) puts the folder back to before the last reply that changed files. In the Pipeline view, **Restore** works for the run on screen. Both are gone after a reload, so also keep your project in git.
- The command check is **not a sandbox**: an approved command can do anything you can. Read it first.
- You can set token and money limits for a run.

More: [security promises](docs/SECURITY.md), [threat model](docs/THREAT_MODEL.md), [reporting a problem](SECURITY.md).

## Settings and commands

Press **Settings** in the Karigar chat for a friendly page (providers, which model does what, safety, budget, export and import). Underneath are these VS Code settings. They are yours, not the project's: a downloaded project cannot change them.

| Setting | What it is |
|---|---|
| `karigar.providers` | The AI services you set up (no keys in here) |
| `karigar.models` | Model setups, for example tool style or temperature |
| `karigar.roles` | Which model each role uses |
| `karigar.safety` | What may happen without asking, command time limit, which files count as tests |
| `karigar.budget` | Token, money, step and try limits |
| `karigar.testCommand` | How to run your tests, for example `npm test`. Empty: Karigar looks for it |
| `karigar.logLevel` | How much Karigar writes to the **Karigar** output panel |
| `karigar.mcpServers` | The plug-in (MCP) servers you added (no keys in here) |
| `karigar.demoMode` | The scripted demo with no model |

Ordinary reads never ask. Reading a secrets file such as `.env` always asks.

Command Palette (`Ctrl+Shift+P`, Mac `Cmd+Shift+P`):

| Command | Does |
|---|---|
| `Karigar: New Task` | Start a new chat |
| `Karigar: Stop` | Stop the chat's work and any pipeline run |
| `Karigar: Switch Mode` | Pick Ask, Act or Pipeline |
| `Karigar: Open Settings` | Open the settings page |
| `Karigar: Set API Key` | Save a key for a provider |
| `Karigar: Test Provider Connection` | Check that a provider answers |
| `Karigar: Open Last Report` | Open the newest pipeline report |
| `Karigar: Add MCP Server` | Add a plug-in that gives Karigar more tools |
| `Karigar: Manage MCP Servers` | Test, turn off, re-key or remove a plug-in |
| `Karigar: Ask Karigar About This` | Put the highlighted code in the message box (also on right-click) |
| `Karigar: Fix with Karigar` | Ask Karigar to fix the highlighted lines (also on right-click) |
| `Karigar: Export Debug Bundle` | Build a bug-report file; you see it before it is saved |

## Limitations

- Not yet tried by hand with each real provider. Quality depends on the model you choose; small free models often fail.
- Only the first folder of a multi-folder workspace is used.
- The command check is not a sandbox.
- Karigar does not push, publish or browse the web.

The honest full list: [docs/LIMITATIONS.md](docs/LIMITATIONS.md). Plans: [docs/ROADMAP.md](docs/ROADMAP.md). Everything Karigar can do: [docs/FEATURES.md](docs/FEATURES.md).

## FAQ

**Is it free?** Karigar is. The model may not be: pick a free tier or a local model to pay nothing.

**Do I need an account?** Not for Karigar. Hosted providers need their own.

**It says "No AI model is set up yet."** Press **Settings** and add a provider, or run `Karigar: Set API Key`.

**Test connection fails.** Check the key, the model name and the address. For Ollama and LM Studio, check the program is running. More in the [error guide](docs/ERRORS.md).

**The agent only talks and never changes files.** Check you are in Act mode, not Ask. Some small models are poor at using tools; try a stronger one, or in Settings edit the provider and set **How it uses tools** to XML.

**How do I undo?** In Act mode, press **Undo last changes**. After a pipeline run, press **Restore** under **Go back** in the Pipeline view. Do either before you reload VS Code; after that, use your own git.

**Does it work offline?** Yes, with a local model.

**Can I use it with a keyboard or screen reader?** See [accessibility](docs/ACCESSIBILITY.md).

## Made by

Karigar is made by **Taha Kotwal** ([TahaKotwal12](https://github.com/TahaKotwal12)).

## Contributing

See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md), the [architecture](docs/ARCHITECTURE.md) and the [code of conduct](CODE_OF_CONDUCT.md).

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
