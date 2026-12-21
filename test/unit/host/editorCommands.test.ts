import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const window = {
  activeTextEditor: undefined as unknown,
  showInformationMessage: vi.fn(),
  showErrorMessage: vi.fn(),
};
let found: unknown[] = [];
vi.mock('vscode', () => ({
  window,
  languages: { getDiagnostics: () => found },
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  Range: class {
    constructor(
      readonly startLine: number,
      readonly startCharacter: number,
      readonly endLine: number,
      readonly endCharacter: number,
    ) {}
  },
}));

const { editorCommands } = await import('../../../src/host/editorCommands');

const lines = ['one', 'two', 'three', 'four'];

function open(path: string, start = 1, end = 2, endCharacter = 3) {
  window.activeTextEditor = {
    selection: {
      start: { line: start, character: 0 },
      end: { line: end, character: endCharacter },
      isEmpty: start === end && endCharacter === 0,
    },
    document: {
      uri: { scheme: 'file', fsPath: path },
      languageId: 'typescript',
      lineAt: (line: number) => ({ text: lines[line]! }),
      getText: (range: { startLine: number; endLine: number }) =>
        lines.slice(range.startLine, range.endLine + 1).join('\n'),
    },
  };
}

function setup(options: { running?: boolean; trusted?: boolean } = {}) {
  const chat = {
    running: options.running ?? false,
    compose: vi.fn(),
    ask: vi.fn(() => options.trusted ?? true),
  };
  const show = vi.fn(async () => {});
  const fs = new InMemoryFileSystem({ '/ws/a.ts': 'x', '/ws/.env': 'x' });
  const commands = editorCommands({
    fs,
    platform: 'linux',
    root: () => '/ws',
    chat,
    show,
  });
  return { chat, show, commands };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.activeTextEditor = undefined;
  found = [];
});

describe('host/editorCommands', () => {
  it('puts the highlighted lines in the message box when asking about them', async () => {
    const { chat, show, commands } = setup();
    open('/ws/a.ts');
    await commands.ask();
    expect(show).toHaveBeenCalled();
    expect(chat.compose).toHaveBeenCalledWith(expect.stringContaining('lines 2-3'));
    expect(chat.compose).toHaveBeenCalledWith(expect.stringContaining('two\nthree'));
    expect(chat.ask).not.toHaveBeenCalled();
  });

  it('does not count a line the selection only touches', async () => {
    const { chat, commands } = setup();
    open('/ws/a.ts', 1, 3, 0);
    await commands.ask();
    expect(chat.compose).toHaveBeenCalledWith(expect.stringContaining('lines 2-3'));
  });

  it('sends the problems on those lines when fixing', async () => {
    const { chat, commands } = setup();
    open('/ws/a.ts');
    const at = (line: number, message: string) => ({
      severity: 0,
      message,
      range: { start: { line, character: 0 }, end: { line, character: 1 } },
    });
    const uri = (window.activeTextEditor as { document: { uri: unknown } }).document.uri;
    found = [[uri, [at(2, 'broken here'), at(3, 'elsewhere')]]];
    await commands.fix();
    expect(chat.ask).toHaveBeenCalledWith(expect.stringContaining('broken here'));
    expect(chat.ask).not.toHaveBeenCalledWith(expect.stringContaining('elsewhere'));
  });

  it('keeps the text in the box when Karigar is busy or may not act', async () => {
    for (const options of [{ running: true }, { trusted: false }]) {
      const { chat, commands } = setup(options);
      open('/ws/a.ts');
      await commands.fix();
      expect(chat.compose).toHaveBeenCalled();
    }
  });

  it.each(['/elsewhere/a.ts', '/ws/.env'])(
    'sends nothing when the file is %s',
    async (path) => {
      const { chat, commands } = setup();
      open(path);
      await commands.ask();
      await commands.fix();
      expect(chat.compose).not.toHaveBeenCalled();
      expect(chat.ask).not.toHaveBeenCalled();
      expect(window.showInformationMessage).toHaveBeenCalledTimes(2);
    },
  );

  it('says what to do when no editor is open', async () => {
    const { commands } = setup();
    await commands.ask();
    expect(String(window.showInformationMessage.mock.calls[0]?.[0])).toContain('Open');
  });

  it('takes a problem that starts above the highlighted lines', async () => {
    const { chat, commands } = setup();
    open('/ws/a.ts');
    const uri = (window.activeTextEditor as { document: { uri: unknown } }).document.uri;
    const range = { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } };
    found = [[uri, [{ severity: 0, message: 'long one', range }]]];
    await commands.fix();
    expect(chat.ask).toHaveBeenCalledWith(expect.stringContaining('long one'));
  });

  it('asks to save first when the file has unsaved changes', async () => {
    const { chat, commands } = setup();
    open('/ws/a.ts');
    (window.activeTextEditor as { document: { isDirty: boolean } }).document.isDirty =
      true;
    await commands.fix();
    expect(chat.ask).not.toHaveBeenCalled();
    expect(String(window.showInformationMessage.mock.calls[0]?.[0])).toContain('Save');
  });
});
