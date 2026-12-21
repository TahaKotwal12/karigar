# Roadmap

What is not built yet. This is a list of intentions, not promises, and there are no dates. Smaller limits noted during reviews are in [REVIEW_NOTES.md](REVIEW_NOTES.md).

## Before the first public release
- A real security contact in [SECURITY.md](../SECURITY.md) and conduct contact in [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).
- Switch on the GitHub settings in [GITHUB_SETUP.md](GITHUB_SETUP.md) and see the workflows pass on GitHub.
- Screenshots for the README and the store listings (`docs/SCREENSHOTS.md`).
- Try it by hand with real providers and record the results (T35), including Pipeline mode with a real model.
- Decide how to publish to the Marketplace now that its tokens are being retired: Trusted Publishing needs a newer `vsce` and a workflow change.

## Next: gaps users will notice
- An "ask before every read" option (the unused `autoApproveReads` setting is kept for it).
- Make `model:` in a role file and `.karigar/agents/planner.md` work.
- Undo for earlier replies and earlier pipeline runs (restore points are saved, but only the newest can be used).
- A notice when the Pipeline waits for approval and its view is hidden.
- Ask before reading other secret files (`id_rsa`, `*.pem`, `secrets.json`), as for `.env`.
- The scripted pipeline demo for installed copies (today it is only in the development window).
- A busy check so that a chat and a pipeline run cannot edit the same folder at once.

- Page preview: open the page Karigar built and let the person send a screenshot back.
- Plug-in tools and the big-project search tools in Pipeline mode.

## Later
- New roles from `.karigar/agents` that the Pipeline actually calls.
- Choosing which folder to work in when a workspace has several.
- Slash commands defined in project files.
- Cleaning up old chats, runs and restore points.
- Coloured diffs in the report.

## Left out of the first version on purpose
MCP client (plug-in tools), browser automation, inline code completions, Amazon Bedrock and Google Vertex (they need signed requests or sign-in), JetBrains, cloud sync, voice, several agents in several windows.

## Not planned
- Telemetry, a Karigar server or accounts.
- A command-line version (the core would allow it, but this project is the extension).

## Documents (after T37)
- A font for non-Western letters in new PDFs, and PDF.js character maps for reading CJK PDFs.
- The paperclip in Pipeline mode (T36c).
- Keeping a document's formatting when it is changed.
