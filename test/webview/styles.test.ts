import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = join(__dirname, '../../webview/src');
const css = readFileSync(join(SOURCE, 'styles.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: (m[1] ?? '').trim(),
  body: m[2] ?? '',
}));
const selectorsWith = (declaration: RegExp) =>
  rules.filter((r) => declaration.test(r.body)).map((r) => r.selector);

const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? sources(path) : [readFileSync(path, 'utf8')];
  });

describe('styles', () => {
  it('moves nothing, so reduced motion needs no special case', () => {
    expect(css).not.toMatch(/animation|transition|@keyframes|scroll-behavior/);
    expect(sources(SOURCE).join('\n')).not.toMatch(/'smooth'|\.animate\(/);
  });

  it('takes every colour from the editor theme', () => {
    const outsideVar = css.replace(/var\([^()]*(\([^()]*\))?[^()]*\)/g, '');

    expect(outsideVar).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it('never fades text, except on a switched-off button', () => {
    expect(selectorsWith(/opacity/)).toEqual(['button:disabled']);
  });

  it('draws a focus ring on every kind of control', () => {
    const ring = selectorsWith(/outline:/).join(' ');

    for (const control of ['button', 'input', 'select', 'textarea', 'summary']) {
      expect(ring).toContain(control);
    }
    expect(ring).toContain('[tabindex]');
  });

  it('shows which button is pressed without relying on colour', () => {
    const pressed = rules.find((r) => r.selector === "button[aria-pressed='true']");

    expect(pressed?.body).toMatch(/text-decoration: underline/);
    expect(pressed?.body).toMatch(/font-weight/);
  });

  it('adds borders in both high contrast themes', () => {
    for (const theme of ['vscode-high-contrast', 'vscode-high-contrast-light']) {
      const own = rules.filter((r) => r.selector.includes(`body.${theme} `));
      expect(own.map((r) => r.body).join('')).toContain('--vscode-contrastBorder');
    }
  });

  it('keeps the ring of the big scrolling areas inside them', () => {
    // Weaker than "[tabindex]:focus-visible", this rule would never apply.
    expect(selectorsWith(/outline-offset: -1px/)).toEqual([
      'main[tabindex]:focus-visible',
    ]);
  });

  it('gives border colours the theme may not have a fallback', () => {
    expect(css).not.toMatch(/var\(--vscode-(input|panel)-border\)/);
  });

  it('leaves the focus ring of a chosen lane alone', () => {
    const lane = selectorsWith(/outline/).filter((s) => s.includes('.selected'));

    expect(lane).toEqual([]);
  });
});
