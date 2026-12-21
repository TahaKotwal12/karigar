import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Uri {
  fsPath: string;
  scheme: string;
}
const uri = (fsPath: string): Uri => ({ fsPath, scheme: 'file' });
const found = (name: string) => ({
  name,
  kind: 11,
  location: { uri: uri('/ws/src/a.ts'), range: { start: { line: 0, character: 0 } } },
});
const root = { uri: uri('/ws'), index: 0 };

let project: Record<string, string[]> = {};
let loaded: string[] = [];
let broken: string[] = [];
let answers: unknown[][] = [];
let asked = 0;
let hang = false;
let dirty = false;
let searched: { base: unknown; pattern: string }[] = [];

vi.mock('vscode', () => ({
  SymbolKind: { 11: 'Function' },
  // Like VS Code: a Windows drive letter comes back in lower case.
  Uri: { file: (path: string) => uri(path.replace(/^[A-Z]:/, (d) => d.toLowerCase())) },
  RelativePattern: class {
    constructor(
      readonly base: unknown,
      readonly pattern: string,
    ) {}
  },
  CancellationTokenSource: class {
    token = { isCancellationRequested: false };
    cancel = () => (this.token.isCancellationRequested = true);
    dispose = () => {};
  },
  commands: {
    executeCommand: async () =>
      hang ? new Promise(() => {}) : answers[Math.min(asked++, answers.length - 1)],
  },
  workspace: {
    workspaceFolders: [root],
    get textDocuments() {
      return loaded.map((path) => ({ uri: uri(path), isDirty: dirty }));
    },
    findFiles: async (include: { base: unknown; pattern: string }) => {
      searched.push(include);
      return (project[include.pattern] ?? []).map(uri);
    },
    openTextDocument: async (at: Uri) => {
      if (broken.includes(at.fsPath)) throw new Error('binary');
      loaded.push(at.fsPath);
      return {};
    },
  },
}));

let editorCodeIndex: typeof import('../../../src/host/codeIndex').editorCodeIndex;
const all = async () => true;

async function symbols(mayLoad: (path: string) => Promise<boolean> = all) {
  const work = editorCodeIndex.symbols('settle', mayLoad);
  await vi.runAllTimersAsync();
  return (await work).map((s) => s.name);
}

beforeEach(async () => {
  vi.resetModules();
  ({ editorCodeIndex } = await import('../../../src/host/codeIndex'));
  vi.useFakeTimers();
  project = {};
  loaded = [];
  broken = [];
  answers = [[]];
  asked = 0;
  hang = false;
  dirty = false;
  searched = [];
});
afterEach(() => vi.useRealTimers());

describe('host/codeIndex symbols', () => {
  it('loads one source file per language and asks again when it knew nothing', async () => {
    project = { '**/src/**/*.{ts,tsx}': ['/ws/src/a.ts'], '**/*.java': ['/ws/B.java'] };
    answers = [[], [], [found('settle')]];
    expect(await symbols()).toEqual(['settle']);
    expect(loaded.sort()).toEqual(['/ws/B.java', '/ws/src/a.ts']);
  });

  it('asks once when the files it would load are loaded already', async () => {
    project = { '**/*.java': ['/ws/B.java'] };
    loaded = ['/ws/B.java'];
    expect(await symbols()).toEqual([]);
    expect(asked).toBe(1);
  });

  it('loads nothing when the first answer has results', async () => {
    project = { '**/*.java': ['/ws/B.java'] };
    answers = [[found('settle')]];
    await symbols();
    expect(loaded).toEqual([]);
  });

  it('gives up after a few tries', async () => {
    project = { '**/*.java': ['/ws/B.java'] };
    expect(await symbols()).toEqual([]);
    expect(asked).toBe(4);
  });
});

describe('host/codeIndex waking the engine', () => {
  it('searches the first folder only', async () => {
    await symbols();
    expect(searched.length).toBeGreaterThan(0);
    expect(searched.every((s) => s.base === root)).toBe(true);
  });

  it('prefers the source folder at the top over a nested one', async () => {
    project = {
      'src/**/*.{ts,tsx}': ['/ws/src/a.ts'],
      '**/src/**/*.{ts,tsx}': ['/ws/webview/src/b.ts'],
    };
    await symbols();
    expect(loaded).toEqual(['/ws/src/a.ts']);
  });

  it('never loads a file Karigar may not read', async () => {
    project = { '**/*.java': ['/ws/secret/A.java', '/ws/B.java'] };
    await symbols(async (path) => !path.includes('secret'));
    expect(loaded).toEqual(['/ws/B.java']);
  });

  it('tries the next file when one cannot be opened', async () => {
    project = { '**/*.java': ['/ws/A.java', '/ws/B.java'] };
    broken = ['/ws/A.java'];
    await symbols();
    expect(loaded).toEqual(['/ws/B.java']);
  });

  it('wakes another language when only look-alike names were found', async () => {
    project = { '**/*.java': ['/ws/B.java'] };
    answers = [[found('settleLater')], [found('settleLater'), found('settle')]];
    expect(await symbols()).toEqual(['settleLater', 'settle']);
    expect(loaded).toEqual(['/ws/B.java']);
  });

  it('does not search again for a language the project lacks', async () => {
    await symbols();
    const first = searched.length;
    await symbols();
    expect(searched.length).toBe(first);
  });

  it('stops waiting as soon as Stop is pressed', async () => {
    project = { '**/*.java': ['/ws/B.java'] };
    const stop = new AbortController();
    let done = false;
    const work = editorCodeIndex.symbols('settle', all, stop.signal);
    void work.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(100);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });
});

describe('host/codeIndex fileSymbols', () => {
  it('gives no answer, not an empty list, when the engine stays silent', async () => {
    hang = true;
    const work = editorCodeIndex.fileSymbols('/ws/a.ts');
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await work).toBeUndefined();
  });

  it('says whether a file has changes that are not saved', async () => {
    loaded = ['/ws/a.ts'];
    expect(editorCodeIndex.unsaved?.('/ws/a.ts')).toBe(false);
    dirty = true;
    expect(editorCodeIndex.unsaved?.('/ws/a.ts')).toBe(true);
    expect(editorCodeIndex.unsaved?.('/ws/other.ts')).toBe(false);
  });

  it('finds an unsaved file although the drive letter is written differently', () => {
    loaded = ['c:\\ws\\a.ts'];
    dirty = true;
    expect(editorCodeIndex.unsaved?.('C:\\ws\\a.ts')).toBe(true);
  });

  it('marks unnamed callbacks and notes where each thing ends', async () => {
    const node = (name: string, end: number, children: unknown[] = []) => ({
      name,
      kind: 11,
      selectionRange: { start: { line: 0, character: 0 } },
      range: { end: { line: end, character: 0 } },
      children,
    });
    answers = [[node('same', 4, [node('a.every() callback', 2, [node('inner', 1)])])]];
    const symbolsFound = (await editorCodeIndex.fileSymbols('/ws/a.ts')) ?? [];
    expect(symbolsFound.map((s) => [s.name, s.kind, s.endLine])).toEqual([
      ['same', 'function', 5],
      ['a.every', 'callback', 3],
      ['inner', 'function', 2],
    ]);
  });
});
