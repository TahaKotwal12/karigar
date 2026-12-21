import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pdfPort } from '../../../src/core/documents/pdf';
import { documentText } from '../../../src/core/documents/read';
import { makeWord } from '../../../src/core/documents/writeWord';
import type { ApprovalDecision, ApprovalRequest } from '../../../src/core/ports';
import { createToolRegistry } from '../../../src/core/tools';
import type { ToolContext } from '../../../src/core/tools/types';
import { nodeFileSystem } from '../../fakes/nodeFileSystem';

let root: string;
let asked: ApprovalRequest[];
let answer: ApprovalDecision;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'karigar-doc-'));
  asked = [];
  answer = { approved: true };
});
afterEach(() => rm(root, { recursive: true, force: true }));

const context = (): ToolContext => ({
  fs: nodeFileSystem,
  root,
  pdf: pdfPort,
  approval: {
    request: async (request) => {
      asked.push(request);
      return answer;
    },
  },
});
const call = (name: string, input: unknown, role = 'agent') =>
  createToolRegistry().execute(name, input, role, context());
const saved = async (name: string) =>
  documentText(name, await readFile(join(root, name)), pdfPort);

describe('tools/readFile with documents', () => {
  it('reads the words of a Word file', async () => {
    await writeFile(join(root, 'a.docx'), makeWord('# Title\nBody words'));
    const outcome = await call('read_file', { path: 'a.docx' });
    expect(outcome.ok).toBe(true);
    expect(outcome.content).toContain('1 | # Title');
    expect(outcome.content).toContain('Body words');
  });

  it('says why a damaged document cannot be read', async () => {
    await writeFile(join(root, 'a.docx'), 'not a zip');
    const outcome = await call('read_file', { path: 'a.docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('could not be opened');
  });
});

describe('tools/createDocument', () => {
  it.each(['r.docx', 'r.xlsx', 'r.pdf'])('writes %s after approval', async (path) => {
    const outcome = await call('create_document', { path, content: 'Taha,91' });
    expect(outcome.ok).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'write', path, before: null });
    expect(await saved(path)).toContain('Taha');
  });

  it('writes nothing when the user says no', async () => {
    answer = { approved: false };
    const outcome = await call('create_document', { path: 'r.docx', content: 'x' });
    expect(outcome.ok).toBe(false);
    await expect(readFile(join(root, 'r.docx'))).rejects.toThrow();
  });

  it('saves the words the user changed before approving', async () => {
    answer = { approved: true, editedContent: 'changed by hand' };
    await call('create_document', { path: 'r.docx', content: 'x' });
    expect(await saved('r.docx')).toBe('changed by hand');
  });

  it('warns on the card that replacing a document loses its formatting', async () => {
    await writeFile(join(root, 'a.docx'), makeWord('old words'));
    await call('create_document', { path: 'a.docx', content: 'new words' });
    const [request] = asked;
    expect(request?.kind === 'write' && request.before).toContain('formatting');
    expect(request?.kind === 'write' && request.before).toContain('old words');
  });

  it('tells the model when PDF letters had to be replaced', async () => {
    const outcome = await call('create_document', { path: 'r.pdf', content: 'नमस्ते' });
    expect(outcome.content).toContain('?');
  });

  it('refuses other endings', async () => {
    const outcome = await call('create_document', { path: 'r.txt', content: 'x' });
    expect(outcome.content).toContain('write_file');
    expect(asked).toHaveLength(0);
  });

  it('is not offered in Ask mode', async () => {
    const outcome = await call(
      'create_document',
      { path: 'r.docx', content: 'x' },
      'ask',
    );
    expect(outcome.ok).toBe(false);
  });

  it('keeps the write rules of the tester role', async () => {
    const outcome = await call(
      'create_document',
      { path: 'r.docx', content: 'x' },
      'tester',
    );
    expect(outcome.ok).toBe(false);
    expect(asked).toHaveLength(0);
  });

  it('is what write_file points to for a document', async () => {
    const outcome = await call('write_file', { path: 'r.docx', content: 'x' });
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('create_document');
  });
});

describe('tools/writeFile with old formats', () => {
  it('does not point at create_document for a file it cannot make', async () => {
    const outcome = await call('write_file', { path: 'a.pptx', content: 'x' });
    expect(outcome.ok).toBe(false);
    expect(outcome.content).not.toContain('create_document');
  });
});
