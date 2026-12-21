/** The documents for users and contributors must keep matching the code. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESETS } from '../../../src/core/providers/presets';
import { createSlashRegistry } from '../../../src/core/slash';
import manifest from '../../../package.json';

const root = resolve(__dirname, '../../..');
const read = (path: string) =>
  readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

const DOCS = [
  'README.md',
  'docs/CONTRIBUTING.md',
  'docs/ARCHITECTURE.md',
  'docs/ROADMAP.md',
  'docs/LIMITATIONS.md',
  'docs/SCREENSHOTS.md',
  'docs/GITHUB_SETUP.md',
  'docs/RELEASE_GUIDE.md',
  'CONTRIBUTING.md',
  ...['PROVIDER_SETUP', 'PIPELINE_GUIDE', 'CUSTOM_AGENTS', 'RULES_FILES'].map(
    (name) => `docs/guides/${name}.md`,
  ),
];

const settings = Object.keys(manifest.contributes.configuration.properties);
const commands = manifest.contributes.commands;
const titles = commands.map((c) => `Karigar: ${c.title}`);

/** Text outside ``` blocks, where headings and links are real. */
const prose = (text: string) => text.replace(/^```[\s\S]*?^```/gm, '');

const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replaceAll(' ', '-');

const anchors = (text: string) =>
  [...prose(text).matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1] ?? ''));

const links = (text: string) =>
  [...prose(text).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? '');

describe.each(DOCS)('%s', (path) => {
  const text = read(path);

  it('names only settings and commands that exist', () => {
    const known = new Set([...settings, ...commands.map((c) => c.command)]);
    const named = text.match(/(?<!\/)\bkarigar\.[a-zA-Z]+/g) ?? [];

    expect(named.filter((name) => !known.has(name))).toEqual([]);
  });

  it('writes command names the way the Command Palette shows them', () => {
    const named = [...text.matchAll(/`(Karigar: [^`<]+)`/g)].map((m) => m[1] ?? '');

    expect(named.filter((name) => !titles.includes(name))).toEqual([]);
  });

  it('names only npm scripts that exist', () => {
    const named = [...text.matchAll(/npm run ([a-z][a-z:_-]*)/g)].map((m) => m[1] ?? '');
    const scripts = Object.keys(manifest.scripts);

    expect(named.filter((name) => !scripts.includes(name))).toEqual([]);
  });

  it('has no broken link to a file or heading', () => {
    const broken = links(text).filter((link) => {
      if (/^[a-z]+:/i.test(link)) return false;
      const [file = '', anchor] = link.split('#');
      const target = file ? resolve(root, dirname(path), file) : join(root, path);
      if (!existsSync(target)) return true;
      if (!anchor || !target.endsWith('.md')) return false;
      return !anchors(readFileSync(target, 'utf8').replace(/\r\n/g, '\n')).includes(
        anchor,
      );
    });

    expect(broken).toEqual([]);
  });
});

describe('README', () => {
  const readme = read('README.md');

  it('has every part a stranger needs', () => {
    const headings = anchors(readme);

    for (const wanted of [
      'what-is-karigar',
      'install',
      'try-the-demo-60-seconds-no-key',
      'quick-start-with-a-free-provider',
      'modes',
      'how-the-pipeline-works',
      'providers',
      'privacy-and-network-policy',
      'safety',
      'limitations',
      'faq',
    ])
      expect(headings).toContain(wanted);
    expect(readme).toContain('```mermaid');
  });

  it('lists every setting, every command of an installed Karigar and every slash command', () => {
    for (const setting of settings) expect(readme).toContain(`\`${setting}\``);
    for (const command of commands.filter((c) => c.command !== 'karigar.demoPipeline'))
      expect(readme).toContain(`\`Karigar: ${command.title}\``);
    for (const slash of createSlashRegistry().list())
      expect(readme).toContain(`\`/${slash.name}\``);
  });

  it('lists every provider and the address it is contacted at', () => {
    for (const preset of PRESETS) {
      expect(readme).toContain(preset.label);
      if (preset.baseUrl)
        expect(readme).toContain(
          new URL(preset.baseUrl).host
            .toLowerCase()
            .replace('your-resource-name', 'YOUR-RESOURCE-NAME'),
        );
    }
  });

  it('names the file that npm run package makes', () => {
    expect(readme).toContain(`${manifest.name}-${manifest.version}.vsix`);
    expect(readme).toContain(manifest.engines.vscode.replace('^', ''));
  });
});

describe('PROVIDER_SETUP', () => {
  const guide = read('docs/guides/PROVIDER_SETUP.md');
  const sections = guide.split(/^## /m).slice(1);
  const headed = (label: string) => sections.find((s) => s.startsWith(`${label}\n`));

  it('has one section per preset, with its address and example models', () => {
    for (const preset of PRESETS) {
      const section = headed(preset.label) ?? '';
      expect(section, preset.label).not.toBe('');
      expect(section).toContain(preset.baseUrl);
      for (const model of preset.defaultModels) expect(section).toContain(model);
    }
  });

  it('puts the free options first', () => {
    const order = sections
      .map((s) => PRESETS.find((p) => s.startsWith(`${p.label}\n`)))
      .filter((p) => p !== undefined)
      .map((p) => Boolean(p.freeTier));

    expect(order).toEqual([...order].sort((a, b) => Number(b) - Number(a)));
  });
});

const sourceFiles = (folder: string): string[] =>
  readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });

describe('ARCHITECTURE', () => {
  const doc = read('docs/ARCHITECTURE.md');
  const files = [...sourceFiles('src'), ...sourceFiles('webview/src')];
  const names = new Set(files.map((path) => path.split('/').at(-1) ?? ''));
  const named = new Set(doc.match(/[A-Za-z][\w.-]*\.tsx?\b/g) ?? []);

  it('names every source file', () => {
    expect([...names].filter((name) => !named.has(name))).toEqual([]);
  });

  it('names no source file that is gone', () => {
    const others = [...sourceFiles('test'), 'vitest.config.mts'].map(
      (path) => path.split('/').at(-1) ?? '',
    );

    expect([...named].filter((n) => !names.has(n) && !others.includes(n))).toEqual([]);
  });
});
