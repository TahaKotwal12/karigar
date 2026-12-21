# Project rules files

A rules file is a note that stays on the desk: "use tabs", "never touch the `legacy` folder", "run tests with `make check`". Karigar gives it to the model with every task, so you do not have to repeat yourself.

## The files

Put any of these in the **root** of your project folder. All that exist are used, in this order:

1. `KARIGAR.md`
2. `AGENTS.md`
3. `CLAUDE.md`
4. `.karigarrules`

They are plain text (Markdown works well). Type `/rules` in the chat to see what is in use.

## An example `KARIGAR.md`

```
# How we work here
- TypeScript, no `any`.
- Run tests with: npm test
- Keep functions small. Do not add new dependencies without asking.
- The folder `generated/` is made by a script: never edit it.
```

## Good rules

- Short and specific beats long and vague. Every word is sent to the model, so it costs tokens.
- Put the most important rules first: long files are cut at the end.
- Say what to do, with the command or folder name.
- Never put keys or passwords in them.

## Rules are advice, not a lock

The model usually follows them, but nothing forces it. The real limits are enforced in code: approvals, the command check, the workspace boundary and the test-file guard. A rules file cannot switch any of those off. To keep Karigar's file tools out of files, use `.karigarignore` (same format as `.gitignore`); a command you approve can still read them.

## Limits

| Limit | Value |
|---|---|
| One file | the first 16,000 characters are used |
| All files together | 40,000 characters, less for a model with a small memory |
| File size | a file over 1 MB is skipped |

A file is also skipped, with a warning, if it is not text, or is a link that leads outside the folder, to a secrets file or to an ignored file.

## When changes take effect

Karigar reads the files when a conversation's instructions are written: at the start of a chat, when you switch mode, and at each step of a pipeline role. After editing a rules file, start a **New chat**.

## Untrusted folders

If you have not trusted the folder, the files are **not read**, and Karigar says so. Instructions from a project you downloaded should not steer the agent before you have looked at it.

For changing how a single pipeline role behaves, see [custom agents](CUSTOM_AGENTS.md).
