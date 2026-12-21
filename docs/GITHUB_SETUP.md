# GitHub settings to switch on

Do these once, after you create the **public** repository and push. All are free for public repositories. GitHub renames menus from time to time: if a name differs, search the settings page for the words.

Think of the files in this project as the rules written on paper, and these settings as the locks that make them count.

## 1. Before the first push
- [ ] Fill in the security contact in [SECURITY.md](../SECURITY.md) and the conduct contact in [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).
- [ ] Compare [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) with the official Contributor Covenant 2.1 page (it was typed, not downloaded).
- [ ] Put your GitHub user name in `.github/CODEOWNERS` and remove the `#`.
- [ ] Decide the main branch name. Your local branch is `master`; GitHub's usual name is `main`. The workflows work with either.
- [ ] Run `npm run scan:secrets` and read what it reports: a push cannot be taken back.

## 2. Settings, "Code security" (or "Advanced Security")
- [ ] **Private vulnerability reporting**: on. This gives the "Report a vulnerability" button that `SECURITY.md` points to.
- [ ] **Secret scanning**: on.
- [ ] **Push protection**: on. It blocks a push that contains a key.
- [ ] **Dependency graph** and **Dependabot alerts**: on.
- [ ] **Dependabot security updates**: on. The weekly version updates come from `.github/dependabot.yml`.

## 3. Settings, "Actions", "General"
- [ ] **Workflow permissions**: "Read repository contents". The release job asks for more by itself.
- [ ] Leave "Allow GitHub Actions to create and approve pull requests" **off**.
- [ ] **Fork pull requests**: require approval for outside collaborators before their workflows run.
- [ ] **Allowed actions**: only actions created by GitHub. Karigar uses nothing else.
- [ ] If offered, require actions to be pinned to a full-length commit SHA.

## 4. Branch protection (Settings, "Rules", "Rulesets"), for the main branch
Do this **after** the first CI run, so the check names can be picked from the list.
- [ ] Require a pull request before merging. (Alone on the project: require 0 approvals, or you cannot merge your own work.)
- [ ] Require status checks to pass: `check (22)`, `check (24)`, `integration`. Leave `audit` out: a new advisory would then block every merge, even unrelated ones. Still read it when it is red.
- [ ] Require branches to be up to date before merging.
- [ ] Block force pushes. Restrict deletions.

## 5. Tags and releases
- [ ] A second ruleset for tags `v*` with "Restrict creations", "Restrict updates" and "Restrict deletions", and **add yourself (Repository admin) to the bypass list**, or you are blocked too. A tag starts a release.
- [ ] Settings, "Environments": create **release** and add yourself under **Required reviewers**. Then nothing is published until you press approve. Under **Deployment branches and tags**, allow only tags `v*`, so no other workflow can reach the secrets.
- [ ] Only when you want to publish to a store: add `VSCE_PAT` (VS Code Marketplace) and `OVSX_PAT` (Open VSX) as secrets **of the `release` environment**. Without them the workflow still makes the GitHub Release and publishes nowhere. How to get them, and a warning about the Marketplace token being retired: [RELEASE_GUIDE.md](RELEASE_GUIDE.md#warning-the-marketplace-token-is-being-retired).

## 6. After the first push, check
- [ ] The **Actions** tab: the four CI checks are green. They have never run on GitHub yet.
- [ ] **Issues**, "New issue": three forms are offered.
- [ ] **Issues**, "Labels": create a label named `provider`, or the provider form adds none.
- [ ] The repository's front page shows the license, code of conduct, contributing and security links.
