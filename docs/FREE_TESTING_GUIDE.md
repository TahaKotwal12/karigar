# FREE TESTING GUIDE (budget: 0 rupees)

You build Karigar with your Claude Code subscription. Claude Code never needs to call the providers Karigar supports: all automated tests use fakes.
To check that Karigar really works with real providers, you test by hand using free options.

## Option A: Ollama (local, fully free)
1. Install Ollama from its website. Start it.
2. Pull a small model that supports tools if you can (check the Ollama model library for "tools" tag). Example sizes: 3B to 8B for ordinary laptops.
3. In Karigar settings choose the "Ollama" preset (base URL http://localhost:11434/v1). No key needed.
4. Small models are weak at agent work. Use them to test plumbing (streaming, tools, XML fallback), not to judge quality.

## Option B: OpenRouter free models
1. Create a free OpenRouter account and an API key.
2. Choose the "OpenRouter" preset and pick a model whose id ends with `:free`.
3. Free models are rate-limited and change often; check the site for what is available today.

## Option C: Google Gemini free tier
1. Create a key in Google AI Studio.
2. Choose the "Gemini" preset. Check current free-tier limits on Google's page before heavy testing.

## Option D: LM Studio (local, free)
Run its local server and use the "LM Studio" preset.

## Where the results go
In [PROVIDER_STATUS.md](PROVIDER_STATUS.md), with the date. Be honest: mark "not tested" for anything you did not run.

## The same test for every provider (T35)
Run in PowerShell, in the Karigar project folder. Change `openrouter` to `ollama` or `gemini` for the others. Each provider gets its own empty VS Code profile, so you see the first run every time.

```
npm run package
$t = "$env:USERPROFILE\karigar-t35"
$p = "openrouter"
node scripts/practice-folder.mjs ts-add-feature "$t\$p"
code --user-data-dir "$t\profile-$p" --extensions-dir "$t\ext-$p" --install-extension karigar-0.1.2.vsix
code --user-data-dir "$t\profile-$p" --extensions-dir "$t\ext-$p" "$t\$p"
```

In the window that opens, trust the folder and click the Karigar icon.

1. **First run**: on the welcome card choose the provider, check the model name, paste the key if asked, press **Save and test**.
2. **Test connection**: run `Karigar: Test Provider Connection` from the Command Palette (`Ctrl+Shift+P`).
3. **Ask**: press **Ask** and send `What does inventory.ts do? Answer in two sentences.` The answer should appear bit by bit and match the file.
4. **Act**: press **Act** and send `Add a method total() to the Inventory class that returns how many items are in stock altogether.` Approve the change and check the file.
5. **Pipeline**: press **Pipeline**, paste the request that `node scripts/practice-folder.mjs` printed, press **Start pipeline**. Approve the plan, the file changes and the test command, and accept at the end. Open the **Report** tab.
6. **Score it** with tests the model never saw: `node scripts/practice-folder.mjs --score ts-add-feature "$t\$p"`. This runs the code the model wrote on your computer, as the Pipeline's own test run does.

Write down for each step: worked or not, and the exact words of any error. Never copy a key.

## Safety while testing
- Test inside a throwaway folder, not your real projects, until T35.
- Never paste real keys into chat with Claude Code or commit them. Keys go only into the Karigar settings box.

## Try all three modes with no key (F5)
1. Press F5 to start the Extension Development Host and open any folder you trust. Turn on the setting `karigar.demoMode` (a scripted AI, no key, no cost).
2. **Ask**: open the Karigar chat, press Ask, type `show me`. The scripted agent tries to write a file and run a command, and Karigar turns both away (Ask is read-only). No approval card appears.
3. **Act**: press Act, type `show me` again. Now approval cards appear for the file write and the command; press Approve.
4. **Pipeline**: run "Karigar: Demo pipeline" from the Command Palette (it only exists while developing with F5), open the Pipeline tab, approve the plan, and watch the team work. Open the Report tab at the end.
5. (Manual check; tests cover the rule but not the look of the banner.) Open the folder as untrusted (VS Code: "Workspace: Manage Workspace Trust") and see the banner and only Ask on.

