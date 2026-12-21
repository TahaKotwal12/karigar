/**
 * Finds every sentence written in the source code, so that docs/ERRORS.md cannot
 * silently fall behind: each one is either listed there or marked as not an error.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const ROOT = join(__dirname, '../../..');

/** The words of a string, template or JSX text; filled-in parts become "…". */
function words(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isJsxText(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    const rest = node.templateSpans.map((span) => `…${span.literal.text}`);
    return node.head.text + rest.join('');
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = words(node.left);
    const right = words(node.right);
    if (left === undefined && right === undefined) return undefined;
    return (left ?? '…') + (right ?? '…');
  }
  return undefined;
}

/**
 * Two words or more that read like a message: ending like a sentence, starting
 * with a capital, or at least four words long.
 */
function isSentence(text: string): boolean {
  const count = text.split(' ').length;
  // Markup is not a message.
  if (count < 2 || text.startsWith('<')) return false;
  return count >= 4 || /^[A-Z]/.test(text) || /[.?!:…]["')]?$/.test(text);
}

/** The parts of a template or "+" that are code, which may hold more words. */
function filledIn(node: ts.Node): ts.Node[] {
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.map((span) => span.expression);
  }
  if (!ts.isBinaryExpression(node)) return [];
  return [node.left, node.right].flatMap((side) => {
    if (ts.isStringLiteralLike(side)) return [];
    return words(side) === undefined ? [side] : filledIn(side);
  });
}

export function sentencesIn(code: string, name = 'file.ts'): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    // Style names look like words but are never read by anyone.
    if (ts.isJsxAttribute(node) && node.name.getText(file) === 'className') return;
    const text = words(node)?.replace(/\s+/g, ' ').trim();
    if (text === undefined) return void ts.forEachChild(node, visit);
    if (isSentence(text)) found.push(text);
    filledIn(node).forEach(visit);
  };
  visit(file);
  return found;
}

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return filesIn(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

/** Every sentence of the extension and its screens, with the first file it is in. */
export function allSentences(): Map<string, string> {
  const found = new Map<string, string>();
  for (const path of ['src', 'webview/src'].flatMap((f) => filesIn(join(ROOT, f)))) {
    const where = relative(ROOT, path).replaceAll('\\', '/');
    for (const text of sentencesIn(readFileSync(path, 'utf8'), path)) {
      if (!found.has(text)) found.set(text, where);
    }
  }
  return found;
}
