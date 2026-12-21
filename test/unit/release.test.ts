import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, so there are no types for it
import { renderIcon } from '../../scripts/make-icon.mjs';

const read = (path: string) => readFileSync(path, 'utf8');
const manifest = JSON.parse(read('package.json')) as Record<string, unknown>;
const REPO = 'https://github.com/TahaKotwal12/karigar';

/** Records of the past. They keep the name the project had when they were written. */
const HISTORY = [
  'docs/PROGRESS.md',
  'docs/TASKS.md',
  'docs/PROMPTS.md',
  'docs/REVIEW_NOTES.md',
  'docs/DECISIONS.md',
  'bench/results/',
  // Settings of the AI assistant used to build this; only the owner changes them.
  '.claude/',
  'test/unit/release.test.ts',
];

const tracked = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard'],
  {
    encoding: 'utf8',
  },
)
  .split('\n')
  .filter((path) => path && !HISTORY.some((old) => path.startsWith(old)));

/** The pixels of an 8-bit RGBA PNG without row filters, which is what make-icon writes. */
function pngPixels(png: Buffer) {
  let at = 8;
  const data: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      data.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return inflateSync(Buffer.concat(data));
}

describe('the name', () => {
  it('has no old name left in any file that describes the product today', () => {
    const left = tracked.filter((path) => {
      let text: string;
      try {
        // The lock file's checksums are random letters and could spell anything.
        text = readFileSync(path, 'latin1').replace(/"integrity": "[^"]*"/g, '');
      } catch {
        return false; // listed by git but just renamed away
      }
      return /apex/i.test(path) || /apex/i.test(text);
    });
    expect(left).toEqual([]);
  });

  it('is Karigar in the manifest when VS Code shows it', () => {
    expect(manifest.name).toBe('karigar');
    expect(manifest.displayName).toBe('Karigar');
    expect(manifest.publisher).toBe('TahaKotwal');
  });
});

describe('the store listing', () => {
  it('links the source, the bug list and the home page when someone reads it', () => {
    expect(manifest.repository).toEqual({ type: 'git', url: `${REPO}.git` });
    expect(manifest.bugs).toEqual({ url: `${REPO}/issues` });
    expect(manifest.homepage).toBe(`${REPO}#readme`);
  });

  it('can be found by category and keyword when someone searches', () => {
    expect(manifest.categories).toEqual(['AI', 'Chat', 'Testing']);
    const keywords = manifest.keywords as string[];
    expect(keywords.length).toBeGreaterThan(5);
    expect(keywords.length).toBeLessThanOrEqual(30);
    expect(new Set(keywords).size).toBe(keywords.length);
  });

  it('has a banner colour and asks for no sponsor money', () => {
    expect(manifest.galleryBanner).toEqual({ color: '#1f2328', theme: 'dark' });
    expect(manifest).not.toHaveProperty('sponsor');
  });

  it('rewrites README links to the repository when it is packaged', () => {
    const scripts = manifest.scripts as Record<string, string>;
    expect(scripts.package).toBe('vsce package');
  });
});

describe('the icon', () => {
  const png = readFileSync(String(manifest.icon));

  it('is a 128x128 PNG when the store asks for it', () => {
    expect(manifest.icon).toBe('media/icon.png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);
  });

  it('matches its SVG drawing when the drawing is rendered again', () => {
    const again = renderIcon(read('media/icon.svg')) as Buffer;
    expect(pngPixels(again).equals(pngPixels(png))).toBe(true);
  });
});

describe('the package contents', () => {
  it('lets in only named files when the .vsix is built', () => {
    const lines = read('.vscodeignore')
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'));
    expect(lines).toEqual([
      '**',
      '!package.json',
      '!README.md',
      '!CHANGELOG.md',
      '!LICENSE',
      '!NOTICE',
      '!out/extension.js',
      '!out/pdf.js',
      '!out/webview/main.js',
      '!out/webview/main.css',
      '!media/icon.png',
      '!media/karigar.svg',
    ]);
  });
});
