# Accessibility

How to use Karigar with only a keyboard or with a screen reader, what Karigar does for
you, and what has not been checked yet.

## Keyboard walkthrough

Keys that work everywhere: `Tab` and `Shift+Tab` move between controls, `Enter`
or `Space` presses a button, `Space` ticks a box or opens a folded section.

### Open the chat

1. Open the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on a Mac).
2. Run **Focus on Chat View**. Karigar's other commands start with "Karigar:", for
   example **New Task**, **Stop**, **Switch Mode** and **Open Settings**.

Tab order in the chat view: New chat, History, Settings, the messages, the message
box, the three modes, then Send or Stop. The three top buttons are icons with names
that screen readers say and a tooltip for the mouse. An open History is shown by a
ring around its icon.

In Ask mode, a request for a change shows an offer above the message box. It is read
out, does not take the cursor, and `Shift+Tab` from the box reaches its two buttons.
The links at the top of Settings scroll to a section and move the cursor to its title.

### First run (welcome card)

1. Tab to a provider and press `Enter`. The cursor moves to the card's title.
2. Tab through address, model and key, then press `Enter` on **Save and test**.
3. When it works, Tab to the sample task and press `Enter`.

**Skip for now** is always the last button on the card.

### Chat

| In the message box | Does |
|---|---|
| `Enter` | sends |
| `Shift+Enter` | new line |
| `@` then letters | lists files; `Up`/`Down` choose, `Enter` or `Tab` picks |
| `/` | lists commands; same keys |
| `Escape` | closes either list, keeping what you typed |

- With the messages focused, the arrow keys and `Page Up`/`Page Down` scroll.
- Code, tool output, commands and diffs can be focused with `Tab` and scrolled.
- **Stop** puts the cursor back in the message box.

### Approvals

When Karigar needs a yes or no, it says "Approval needed" but **does not move your
cursor**, so a key you were already pressing cannot approve anything.

1. From the message box press `Shift+Tab` until you reach the card's buttons.
2. **Approve** answers. The cursor stays on the card.
3. **Reject** opens a reason box with the cursor in it. `Enter` sends the
   rejection, `Escape` goes back to the Reject button.
4. **Edit then approve** opens the file text with the cursor in it. `Escape`
   goes back and keeps what you typed while the card stays on screen (opening
   History or switching mode throws it away).
5. **View diff** opens VS Code's own diff editor.

### History

`Enter` on a chat opens it. **Delete** asks first, with the cursor on **Keep**.

### Pipeline

1. Choose **Pipeline** mode, type what you want, press `Ctrl+Enter`
   (`Cmd+Enter` on a Mac).
2. When the plan arrives, **Approve plan** and **Cancel run** come first, then
   the tasks. Each task is read out in words; press `Enter` or `Space` on it to
   open its boxes. **Add a task** moves you to the new title; **Remove** moves you
   to **Add a task**.
3. `Shift+Tab` back to **Approve plan** or **Cancel run** when you are ready.
4. Each role of each task is a button that says its state. Press it, then Tab
   forward to read what that role did, below the task list.
5. Approvals and other questions appear above the task list. After you answer,
   the cursor stays on the Pipeline screen.
6. **Run** and **Report** switch between the live run and the proof report.

### Settings

- Adding or editing a provider moves the cursor to the form. **Close** returns
  you to the button that opened it.
- **Remove** asks first, with the cursor on **Keep**.
- Switching on "without asking" for changes or commands asks again, with the
  cursor on **Keep asking**.

## Screen readers

Karigar has one quiet "live region" (a spot a screen reader watches) in the chat
and one in the Pipeline. They say:

- Chat: "Karigar is working", the finished reply (once, not word by word; long
  replies are cut at 600 characters and code is read as "code block"),
  "Approval needed: …", "Karigar is waiting for your answer", warnings, and the
  answers to `/` commands.
- Pipeline: that a plan is being written, that the run is working or waiting
  for you, "Approval needed: …", new warnings, and how the run ended.

Errors are marked as alerts. States are written in words
("✓ done", "✗ failed"), never shown by colour alone.

## Looks

- All colours come from your VS Code theme.
- The chosen mode or tab is underlined and bold, not only coloured.
- Every control has a focus ring.
- In both high contrast themes, buttons, boxes and your own messages get
  borders, and switched-off buttons get dashed ones.
- Nothing is animated and nothing scrolls smoothly, so "reduce motion" needs no
  setting.

## What is tested, and what is not

Automated (`test/webview/accessibility*.test.tsx`, `styles.test.ts`): the
announcements, where the cursor goes, the Escape keys, names for controls,
and the style rules above. These run in a simulated page, not a real browser.

**Not checked by anyone yet:**

- A real screen reader (NVDA, JAWS, VoiceOver, Orca).
- A full keyboard-only run by a person inside VS Code.
- How it looks in light, dark and both high contrast themes. Contrast comes
  from the theme; Karigar does not measure it.
- Zoom at 200% and very narrow side bars.

## Known gaps

- While you are in Ask or Act mode, a Pipeline run is hidden and its questions
  are not read out. If the Karigar view is closed or hidden, VS Code shows an
  "Karigar is waiting" notice for a plan or other question, but **not** for a
  Pipeline file or command approval.
- Opening a lane's details does not move the cursor to them.
- Opening a saved chat with errors in it may read those errors again.
- The extra explanation on a switched-off mode button is a mouse tooltip; the
  same text is in the banner above.

Found a problem? Please report it with your screen reader and theme names.
