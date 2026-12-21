# UX spec

## Surfaces
1. **Sidebar view** (Activity Bar icon "Karigar"): chat + pipeline.
2. **Native diff editor** for approvals (virtual documents via TextDocumentContentProvider).
3. **Status bar item**: current mode. Click opens quick pick. (Model and tokens are shown in the panel.)
4. **Settings panel** (webview tab): providers, models, roles, safety, budgets.
5. **Proof report** opens as a webview tab with an "Open Markdown" button.
6. **Commands** (Command Palette): Karigar: New Task, Stop, Set API Key, Switch Mode, Open Settings, Open Last Report, Export Debug Bundle, Test Provider Connection.

## Sidebar layout
Header: name, then icon buttons for new chat, history and settings; the auto-approve warning when something goes ahead without asking. Under it, in Ask and Act, a meter: how full the context window was at the last reply, and tokens and cost of the chat. Each message is headed "You" or "Karigar"; yours sit right in a coloured bubble.
Body: message stream. Message types: user, assistant (streamed Markdown), tool card (collapsible; shows tool, path or command, result summary), approval card
(Approve / Reject / View diff / Edit), checkpoint chip (Restore), error card (plain words + fix suggestion), pipeline timeline.
Footer: one box holding the input (Enter send, Shift+Enter newline), the mode switch (Ask / Act / Pipeline) and Send, which Stop replaces while running; @file mention autocomplete and slash command menu above it; a quiet line below with the model and approval counts. In Pipeline mode the box holds only the mode switch.

Attachments (Ask and Act): one paperclip button takes any file; pasting and dropping work too (VS Code needs Shift held while dropping). At most 4 a message. Pictures: PNG, JPEG or WebP. Word, Excel, PowerPoint, PDF and text files: their words are sent, up to 10 MB a file. Each shows as a preview or a file chip with a remove button, with a note about what is sent. The sent message names them; saved chats keep only the names of pictures, and keep the words of files (with keys hidden). Unsent attachments stay while the panel is hidden (held in memory, never written to disk).

Read aloud: a speaker button beside the paperclip reads the last reply with a voice installed on the computer (never an online one); press again to stop. Microphone: a button at the top right of the message box puts the cursor there and opens Windows voice typing (the same as Win+H), so spoken words appear in the box to check before sending. A VS Code panel is not given the microphone, so Karigar never hears or sends the sound; Windows sends it to Microsoft to turn it into text. Windows only; elsewhere, or if it cannot be opened, a notice says which keys to press.

## Pipeline timeline
The empty screen says in four short lines what the team does. At the plan gate, Approve plan and Cancel run come first, each task is shown as words, with every "done when" line, and its editing boxes folded away, the risks fold into one line, and the steps below stay hidden.
After approval: one block per task with five slim steps (Architect, Tester, Developer, Verify, Reviewer), each a mark (○ waiting, ● working, ✓ done, ✗ failed, – skipped, ■ stopped) and a name. A working step shows its time; an opened step says how often it ran, for how long and on how many tokens. A task says its attempt number from the second try.
Click a lane to see that agent's messages. Gates appear inline: "Approve plan", "Task failed 3 times: Retry / Edit / Skip / Stop".

## First-run experience (must take under 3 minutes)
Welcome card: choose provider (free options highlighted: Ollama, OpenRouter free, Gemini free) -> paste key or pick local model -> "Test connection" -> sample task button
("Explain this project"). No account, no email.

## Rules
- Never block the editor. Everything streams. Stop works within 1 second.
- Plain words in errors: what happened, why, what to do next. Every message is listed in docs/ERRORS.md, and a test keeps that list complete.
- Show cost and tokens always, with "estimated" labelled when estimated.
- Accessible: keyboard navigation, focus rings, ARIA roles, respects theme and high-contrast, no colour-only meaning. Details, keyboard walkthrough and open gaps: docs/ACCESSIBILITY.md.
- Copy buttons on code blocks. Long outputs collapsed with "show more".
- Do not auto-open files in the editor unless the user approves a diff.

## Empty, loading and error states are part of every UI task
Each component needs: empty state, loading state, error state, and a screenshot or description in the Task Report.

## Asking for a change in Ask mode
A request that reads like a change ("create a file", "fix this") is not sent at once. A card offers **Switch to Act and send** or **Just answer in Ask**. Nothing switches without a click, never in an untrusted folder, and approvals work as usual after the switch.

## From the editor
Right-click: "Ask Karigar About This" (needs a selection) fills the message box; "Fix with Karigar" sends at once in Act mode, or fills the box when Karigar is busy or the folder is not trusted. A file with unsaved changes must be saved first.

## Plug-in servers
"Add MCP Server" and "Manage MCP Servers" are quick-pick menus, opened from the Plug-ins button in the top bar, the settings page or the Command Palette. A failed server shows one warning in the chat and the chat carries on. Each call shows an approval card with the server, the tool and the values.

## Slash commands
Type "/" at the start of the box to see the menu (arrows and Enter or Tab complete, a click works too). `/ask`, `/act`, `/pipeline` switch mode (words after `/ask` or `/act` are sent as the first message), `/new` starts a new chat, `/stop` stops the work, `/restore` opens the Pipeline view where checkpoints are restored, `/cost` shows tokens and money, `/rules` shows the project rules, `/model` shows the model, `/help` lists them all. Text like `/etc/hosts` is a normal message. After a reply that changed files, an **Undo last changes** button appears; a second click confirms.
