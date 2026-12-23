# RELEASE GUIDE (you do these by hand; Claude is not allowed to publish)

Verified against the official docs: vsce is the tool for packaging and publishing to the VS Code Marketplace, and ovsx publishes to Open VSX
(used by VSCodium, Cursor-like editors and others). Re-check the official pages before releasing because accounts and token flows change.

## The name (checked 2026-12-10)
The extension is **Karigar** (renamed in T34; decision 27 in [DECISIONS.md](DECISIONS.md)). Id: `TahaKotwal.karigar`. Repository: `https://github.com/TahaKotwal12/karigar`.

- **Open VSX has another extension called KARIGAR** ("360° Code Audit & 3D Code Map", namespace `KANAKPRABHAKAR`, a code checking tool; source `github.com/Kanak234/karigar`). You chose to keep the name anyway. Expect some mix-ups in search.
- **The VS Code Marketplace was not searched**: its search page could not be read. Search it yourself for "Karigar". It refuses a display name that another extension already uses.
- **Not checked:** trademarks, domain names, whether the publisher id `TahaKotwal` is free, and whether the repository exists.

To rename later, do it before the first publish: afterwards a new name is a new extension.

## Accounts (all free)
1. GitHub account and a new PUBLIC repo (free Actions).
2. VS Code Marketplace: Microsoft account, Azure DevOps organisation, personal access token with Marketplace "Manage" scope, then create a publisher with the id `TahaKotwal` (if it is taken, change `publisher` in `package.json`).
   Official guide: code.visualstudio.com/api/working-with-extensions/publishing-extension
3. Open VSX: log in at open-vsx.org with GitHub, sign the publisher agreement, create an access token, then `npx ovsx create-namespace TahaKotwal -p <token>`.

## Warning: the Marketplace token is being retired
The official VS Code publishing page (read 2026-12-10) says Azure DevOps **global personal access tokens**, the kind described under "Accounts" above, are retired on **1 December 2026**; Microsoft's DevOps blog says this was postponed to **27 January 2027**. So `VSCE_PAT` may not work, or may soon stop. The page now recommends **Trusted Publishing** from GitHub Actions, with no stored token (`vsce publish --oidc`). That needs a newer `vsce` than this project has (3.9.2) and a change to the release workflow: decide this before the first publish. Open VSX tokens are not affected.

## Steps
1. `npm ci && npm run lint && npm run typecheck && npm test && npm run build`
2. `npm run package` produces `karigar-0.1.2.vsix`. Try it as under "Try the .vsix in a clean profile" below.
3. Put the code on GitHub (first time only). Do "Before the first push" in [GITHUB_SETUP.md](GITHUB_SETUP.md), create an **empty public** repository named `karigar`, then run `git remote add origin https://github.com/TahaKotwal12/karigar.git` and `git push -u origin master`.
   Then tag. The tag must match `version` in `package.json`: for `0.1.2` use `git tag v0.1.2`. For another number, change `version` first (the `.vsix` name and the README change with it) and commit. Push the tag with `git push origin v0.1.2`. (If you renamed your branch to `main`, push `main` instead of `master`.)
   **Pushing the tag starts the release workflow**, which publishes and creates the GitHub Release by itself. In that case do not do steps 4 and 5 by hand.
4. Publish: `npx @vscode/vsce publish -p <PAT>` and `npx ovsx publish <file>.vsix -p <token>`.
   Put tokens in your shell only for that command. For the release workflow, save `VSCE_PAT` and `OVSX_PAT` as secrets of the `release` environment, not of the whole repository ([GITHUB_SETUP.md](GITHUB_SETUP.md)).
5. Create the GitHub Release with the .vsix attached and a short list of changes from [CHANGELOG.md](../CHANGELOG.md). The go/no-go list is in [LAUNCH.md](LAUNCH.md).

## Try the .vsix in a clean profile
A "clean profile" is a VS Code with no settings and no other extensions, like trying an app on a new phone. In PowerShell, inside the project folder:

```
npm ci
npm run package
$clean = "$env:TEMP\karigar-clean"
code --user-data-dir "$clean\data" --extensions-dir "$clean\ext" --install-extension karigar-0.1.2.vsix
code --user-data-dir "$clean\data" --extensions-dir "$clean\ext"
```

You should see `successfully installed`, then a new VS Code window with a **Karigar** icon in the Activity Bar. Run [the demo in the README](../README.md#try-the-demo-60-seconds-no-key). Your normal VS Code is not touched. To install it in your normal VS Code instead: `code --install-extension karigar-0.1.2.vsix`.

## What is in the .vsix
Built in T34: about 376 KB, 10 files of ours plus 2 that vsce adds. `.vscodeignore` leaves out everything except these:

| File | Size | Why |
|---|---|---|
| `package.json` | 8 KB | Name, commands, settings |
| `readme.md` | 13 KB | The store page |
| `changelog.md` | 2 KB | What changed |
| `LICENSE.txt`, `NOTICE` | 11 KB | The licence |
| `media/icon.png` | 2 KB | Store icon (drawn from `media/icon.svg` with `node scripts/make-icon.mjs`) |
| `media/karigar.svg` | under 1 KB | Activity Bar icon |
| `out/extension.js` | 802 KB | The extension |
| `out/webview/main.js`, `main.css` | 509 KB | The chat screen |

(Sizes before compression.) Packaging also rewrites the README's relative links to point at the GitHub repository.

## The release workflow (`.github/workflows/release.yml`)
Pushing a tag that starts with `v` runs it:

1. **build**: checks that the tag matches `version` in `package.json`, runs lint, typecheck, tests, build and the integration tests, and packages the `.vsix`.
2. **github-release**: creates the GitHub Release with the `.vsix` attached and notes made by GitHub.
3. **publish**: publishes to the VS Code Marketplace only if the secret `VSCE_PAT` exists, and to Open VSX only if `OVSX_PAT` exists.

A tag with a `-` in it (for example `v0.1.0-rc1`) is a trial: it becomes a **pre-release** on GitHub and is never published to a store. If you use the workflow, skip steps 4 and 5 above. Set up the `release` environment first: [GITHUB_SETUP.md](GITHUB_SETUP.md).

It has **never run on GitHub**. Try a `-rc` tag first. If only **publish** fails, use "Re-run failed jobs": the release stays, and a store that already has the version is skipped. Before "Re-run all jobs", or if **github-release** failed and left a release behind, delete that release first.

## Before you publish checklist
Ticked boxes were checked in T34 on 2026-12-10, on Windows only. Open boxes need you.

- [x] Name `Karigar` and publisher id `TahaKotwal` set in `package.json` (read "The name" above)
- [ ] Publisher `TahaKotwal` created on the Marketplace and namespace on Open VSX
- [x] Icon: `media/icon.png`, 128x128 PNG, original drawing
- [x] Licence: Apache-2.0, `LICENSE` and `NOTICE` are in the `.vsix`
- [x] `repository`, `bugs`, `homepage` set in `package.json`
- [ ] That GitHub repository is public and the code is pushed
- [ ] README with screenshots or a GIF ([SCREENSHOTS.md](SCREENSHOTS.md): none yet)
- [x] `engines.vscode` is `^1.146.0`, the version the integration tests ran on
- [x] `.vscodeignore` lets in only the files listed above
- [x] The `.vsix` installs into an empty profile, starts and offers its 8 commands
- [ ] You tried it yourself in a clean profile and ran the demo
- [x] Privacy statement and network policy are in the README
- [ ] `docs/PROVIDER_STATUS.md` says honestly what is tested (being filled in T35)
- [ ] Security checklist in [SECURITY.md](SECURITY.md) done (one box open: your private reporting contact)
- [x] `CHANGELOG.md` written
- [ ] Conduct contact filled in `CODE_OF_CONDUCT.md`
- [ ] Decided how to publish to the Marketplace (read the token warning above)
