# Dependencies and licenses

Checked on the day T28a was done, from the installed packages (`node_modules/<name>/package.json`) and `npm audit`. The rule (the project rules): only the allow-list below, and only permissive licenses (MIT, Apache-2.0, BSD, ISC). A test (`test/unit/supplyChain.test.ts`) fails if a dependency in `package.json` is missing from these tables or has a license that is not permissive.

## Runtime (shipped inside the extension)
| Package | Version | License | Why |
|---|---|---|---|
| react | 19.3.1 | MIT | The chat and pipeline screens |
| react-dom | 19.3.1 | MIT | Draws the screens |
| zod | 4.6.7 | MIT | Checks every message and file we read |
| dompurify | 3.5.1 | (MPL-2.0 OR Apache-2.0) | Cleans Markdown before it is shown. We use it under Apache-2.0 |
| marked | 18.4.1 | MIT | Turns Markdown into HTML (then cleaned) |
| diff | 9.0.0 | BSD-3-Clause | Shows what a change did |
| picomatch | 4.0.7 | MIT | Matches file patterns (test files, ignores) |
| ignore | 7.0.17 | MIT | Reads `.gitignore` style rules |
| pdfjs-dist | 4.10.38 | Apache-2.0 | Reads the words of a PDF (approved by the owner, 2026-12-11) |
| pdf-lib | 1.17.1 | MIT | Makes a new PDF (approved by the owner, 2026-12-11) |

Transitive runtime packages (installed by the ones above): `scheduler` (MIT, from react-dom) and `@types/trusted-types` (MIT, types only, from dompurify); from pdf-lib: `@pdf-lib/standard-fonts` (MIT), `@pdf-lib/upng` (MIT), `pako` (MIT AND Zlib) and `tslib` (0BSD). pdfjs-dist can also install `@napi-rs/canvas` (MIT) as an optional extra; it is not shipped. The PDF libraries are built into their own file, `out/pdf.js`, loaded only when a PDF is used.

## Development only (never shipped)
| Package | Version | License | Why |
|---|---|---|---|
| typescript | 5.9.3 | Apache-2.0 | Type checking |
| esbuild | 0.28.2 | MIT | Builds the extension and the screens |
| vitest | 4.1.12 | MIT | Runs the tests |
| jsdom | 31.0.1 | MIT | A fake browser for screen tests |
| @testing-library/react | 16.3.3 | MIT | Tests for screens |
| @testing-library/dom | 10.4.2 | MIT | Required partner of @testing-library/react |
| @vitest/coverage-v8 | 4.1.12 | MIT | Test coverage report (`npm run coverage`) |
| eslint | 10.16.0 | MIT | Lint |
| typescript-eslint | 8.75.0 | MIT | Lint rules for TypeScript |
| prettier | 3.10.2 | MIT | Formatting |
| @vscode/vsce | 3.9.2 | MIT | Packages the extension (`npm run package`) |
| @vscode/test-electron | 3.1.0 | MIT | Downloads and starts a real VS Code for the integration tests |
| @types/node | 20.19.43 | MIT | Types |
| @types/picomatch | 4.0.3 | MIT | Types |
| @types/react | 19.3.3 | MIT | Types |
| @types/react-dom | 19.3.0 | MIT | Types |
| @types/vscode | 1.146.0 | MIT | Types of the VS Code API |

### Not on the allow-list
`@testing-library/dom` (a required partner of `@testing-library/react`, which is on the list) and `@vitest/coverage-v8` (the coverage report) are not named on the allow-list. Both are MIT and dev-only. They are listed here so the owner can approve or remove them. Also, `@vscode/vsce-sign` (deep inside `@vscode/vsce`) has Microsoft's own license ("SEE LICENSE IN LICENSE.txt"), not a permissive one; it is a packaging helper that is never shipped, but the owner should know.

### Licenses deeper in the dev tree
The development tree (about 460 packages) is mostly MIT, ISC, BSD and Apache-2.0. A few build-tool packages use other licenses; none is shipped in the extension: BlueOak-1.0.0 (permissive; glob, minimatch and friends), Artistic-2.0 (`istextorbinary` family, used by vsce), MPL-2.0 (`lightningcss`), WTFPL, Zlib (part of `pako`), `jszip` (MIT or GPL-3.0: we use it under MIT), Python-2.0 (`argparse`), CC-BY-3.0 and CC0-1.0 (license data lists), 0BSD, and Microsoft's own license for `@vscode/vsce-sign`.

## Vulnerability check (`npm audit`)
- **Shipped code** (`npm audit --omit=dev`): 0 vulnerabilities. CI fails on any.
- **Everything** (`npm audit --audit-level=high`): no high or critical. CI fails on those.
- **Known and accepted (moderate, dev only), checked again in T28d: 7 findings**, all inside `@vscode/vsce` (the packaging tool): `glob` and `minimatch` (denial of service by crafted glob patterns, a `minimatch.escape()` mix-up), and, new since T28a, `css-what` with `css-select`, `cheerio-select`, `cheerio` and `@vscode/vsce` itself (deeply nested or crafted CSS selectors). They only run when we package the extension, on our own files. The only fix npm offers is a breaking change of `@vscode/vsce`, so we wait for a normal release. Re-check at every release.

## Supply-chain rules
- `package-lock.json` is committed; CI uses `npm ci`.
- No `preinstall`, `install` or `postinstall` scripts in our `package.json` (a test checks). Development packages `esbuild`, `keytar`, `@vscode/vsce-sign` and `fsevents` do run install scripts.
- GitHub Actions are pinned to a full commit, with the version in a comment (a test checks). Only actions made by GitHub are used: `checkout`, `setup-node`, `upload-artifact`, `download-artifact`. Dependabot proposes updates. The `audit` job runs once, apart from the Node matrix.
- A Dependabot pull request that changes a version fails a test until the table above shows the new version.
- Adding a dependency: stop, check the license is permissive, update this file (the test will fail until you do), and tell the owner.

## Tools used only in the release workflow or by hand
| Tool | License | Where | Note |
|---|---|---|---|
| `ovsx` 1.5.0 | EPL-2.0 | `release.yml`, publishing to Open VSX | Not on the permissive list; the owner approved it (DECISIONS 26). Never shipped, not in `package.json`. Its own dependencies are not locked |
| `actionlint` | MIT | By hand, to check the workflow files | Not part of the project; the owner approved running it through Docker |
