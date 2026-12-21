import { describe, expect, it } from 'vitest';
import type { CodeIndexPort, CodeSymbol, Place } from '../../../src/core/ports';
import { codeTools } from '../../../src/core/tools/codeTools';
import { setup } from './setup';

const symbol = (name: string, path: string, line = 2): CodeSymbol => ({
  name,
  kind: 'function',
  path: `/ws/${path}`,
  line,
  column: 1,
  depth: 0,
});

interface Fake {
  symbols?: CodeSymbol[];
  inFile?: CodeSymbol[];
  references?: Place[] | null;
  files?: string[];
}

function make(fake: Fake, files: Record<string, string> = {}) {
  const made = setup({
    'src/a.ts': 'import x\nexport function settleTrade() {}\n',
    'src/b.ts': 'settleTrade();\n',
    '.env': 'x',
    ...files,
  });
  const index: CodeIndexPort = {
    symbols: async () => fake.symbols ?? [],
    fileSymbols: async () => fake.inFile ?? [],
    references: async () =>
      fake.references === null ? undefined : (fake.references ?? []),
    files: async () => fake.files ?? [],
  };
  codeTools(index).forEach((tool) => made.registry.register(tool));
  return made;
}

describe('tools/codeTools find_symbol', () => {
  it('gives the place and the line of each definition', async () => {
    const made = make({ symbols: [symbol('settleTrade', 'src/a.ts')] });
    const outcome = await made.run('find_symbol', { name: 'settleTrade' });
    expect(outcome.content).toContain(
      'src/a.ts:2 function settleTrade | export function settleTrade() {}',
    );
  });

  it('lists exact names before longer ones', async () => {
    const made = make({
      symbols: [
        symbol('settleTradeLater', 'src/b.ts', 1),
        symbol('settleTrade', 'src/a.ts'),
      ],
    });
    const outcome = await made.run('find_symbol', { name: 'settleTrade' });
    const at = (text: string) => outcome.content.indexOf(text);
    expect(at('src/a.ts')).toBeLessThan(at('src/b.ts'));
  });

  it('shows who uses it when asked', async () => {
    const made = make({
      symbols: [symbol('settleTrade', 'src/a.ts')],
      references: [{ path: '/ws/src/b.ts', line: 1 }],
    });
    const outcome = await made.run('find_symbol', { name: 'settleTrade', uses: true });
    expect(outcome.content).toContain(
      'Used in (the one at src/a.ts:2):\nsrc/b.ts:1 | settleTrade();',
    );
  });

  it('leaves out places outside the folder and in secret files', async () => {
    const made = make({
      symbols: [symbol('k', '.env', 1), { ...symbol('k', 'x.ts'), path: '/other/x.ts' }],
    });
    const outcome = await made.run('find_symbol', { name: 'k' });
    expect(outcome.content).not.toContain('.env:1');
    expect(outcome.content).not.toContain('/other');
  });

  it('searches the text when VS Code knows no such name', async () => {
    const outcome = await make({}).run('find_symbol', { name: 'settleTrade' });
    expect(outcome.ok).toBe(true);
    expect(outcome.content).toContain('text search');
    expect(outcome.content).toContain('src/a.ts');
  });

  it('names the definition whose uses it lists', async () => {
    const outcome = await make({
      symbols: [symbol('settleTrade', 'src/a.ts')],
      references: [{ path: '/ws/src/b.ts', line: 1 }],
    }).run('find_symbol', { name: 'settleTrade', uses: true });
    expect(outcome.content).toContain('Used in (the one at src/a.ts:2):');
  });

  it('gives no uses for a name that only resembles the one asked', async () => {
    const outcome = await make({
      symbols: [symbol('settleTradeLater', 'src/a.ts')],
    }).run('find_symbol', { name: 'settleTrade', uses: true });
    expect(outcome.content).toContain('No definition is named exactly');
    expect(outcome.content).not.toContain('Used in');
  });

  it('does not call code unused when the engine did not answer', async () => {
    const outcome = await make({
      symbols: [symbol('settleTrade', 'src/a.ts')],
      references: null,
    }).run('find_symbol', { name: 'settleTrade', uses: true });
    expect(outcome.content).toContain('did not answer');
  });

  it('finds a name that starts with a dollar sign by text', async () => {
    const outcome = await make({}, { 'j.js': 'const $sum = 1;\n' }).run('find_symbol', {
      name: '$sum',
    });
    expect(outcome.content).toContain('j.js');
  });

  it.each(['a b', 'x.*', ''])('refuses %j as a name', async (name) => {
    expect((await make({}).run('find_symbol', { name })).ok).toBe(false);
  });
});

describe('tools/codeTools file_outline', () => {
  it('lists what is in a file, nested by depth', async () => {
    const inFile = [
      { ...symbol('Book', 'src/a.ts', 1), kind: 'class' },
      { ...symbol('add', 'src/a.ts', 3), kind: 'method', depth: 1 },
    ];
    const outcome = await make({ inFile }).run('file_outline', { path: 'src/a.ts' });
    expect(outcome.content).toContain('1: class Book\n3:   method add');
  });

  it('falls back to the lines that look like definitions', async () => {
    const outcome = await make(
      {},
      {
        'm.py': 'import os\nclass Order:\n    def total(self):\n        return 1\n',
      },
    ).run('file_outline', { path: 'm.py' });
    expect(outcome.content).toContain('2: class Order:');
    expect(outcome.content).toContain('3:     def total(self):');
    expect(outcome.content).not.toContain('return');
  });

  it.each(['.env', '../x', 'src', 'nope.ts'])('gives no outline of %s', async (path) => {
    expect((await make({}).run('file_outline', { path })).ok).toBe(false);
  });
});

describe('tools/codeTools project_overview', () => {
  it('counts folders and kinds of file and names the key ones', async () => {
    const files = [
      'package.json',
      'README.md',
      'services/pay/pom.xml',
      'services/pay/A.java',
      'services/pay/B.java',
      'web/app.ts',
      '.env',
    ];
    const outcome = await make({ files }).run('project_overview', {});
    expect(outcome.content).toContain('6 files');
    expect(outcome.content).toContain('services/ (3)');
    expect(outcome.content).toContain('.java 2');
    expect(outcome.content).toContain('services/pay/pom.xml');
    expect(outcome.content).not.toContain('.env');
  });

  it('can look inside one folder', async () => {
    const files = ['services/pay/A.java', 'services/risk/B.java', 'web/app.ts'];
    const outcome = await make({ files }).run('project_overview', { path: 'services' });
    expect(outcome.content).toContain('pay/ (1)');
    expect(outcome.content).not.toContain('web');
  });

  it('says so when the list was cut off', async () => {
    const files = Array.from({ length: 50_000 }, (_, i) => `src/f${i}.ts`);
    const outcome = await make({ files }).run('project_overview', {});
    expect(outcome.content).toContain('at least');
    expect(outcome.content.length).toBeLessThan(10_000);
  });
});

describe('tools/codeTools', () => {
  it('only reads, so Ask may use them', () => {
    const names = make({})
      .registry.toolsFor('ask')
      .map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['find_symbol', 'file_outline', 'project_overview']),
    );
  });
});

describe('tools/codeTools file_outline of code engine symbols', () => {
  const at = (name: string, kind: string, depth: number, line: number) => ({
    ...symbol(name, 'src/a.ts', line),
    kind,
    depth,
  });

  it('leaves out what is local to a function and keeps the rest', async () => {
    const made = make({
      inFile: [
        at('Journal', 'class', 0, 1),
        at('marks', 'property', 1, 2),
        at('restore', 'method', 1, 3),
        at('safetyId', 'variable', 2, 4),
        at('reason', 'property', 3, 5),
        at('later', 'function', 2, 6),
        at('temp', 'variable', 3, 7),
        at('LIMIT', 'variable', 0, 9),
      ],
    });
    const { content } = await made.run('file_outline', { path: 'src/a.ts' });
    for (const kept of ['Journal', 'marks', 'restore', 'later', 'LIMIT']) {
      expect(content).toContain(kept);
    }
    for (const dropped of ['safetyId', 'reason', 'temp']) {
      expect(content).not.toContain(dropped);
    }
  });

  it('keeps a local that spans several lines, such as a handler', async () => {
    const made = make({
      inFile: [
        at('Form', 'function', 0, 1),
        { ...at('handleSubmit', 'constant', 1, 2), endLine: 9 },
        { ...at('tiny', 'constant', 1, 10), endLine: 10 },
      ],
    });
    const { content } = await made.run('file_outline', { path: 'src/a.ts' });
    expect(content).toContain('handleSubmit');
    expect(content).not.toContain('tiny');
  });

  it('drops a callback but keeps the functions written inside it', async () => {
    const made = make({
      inFile: [
        at('store', 'variable', 0, 1),
        at('create', 'callback', 1, 1),
        at('addItem', 'function', 2, 2),
        at('n', 'variable', 3, 3),
      ],
    });
    const { content } = await made.run('file_outline', { path: 'src/a.ts' });
    expect(content).toContain('addItem');
    expect(content).not.toContain('create');
    expect(content).not.toContain('variable n');
  });

  it('says that names alone do not tell what the code does', async () => {
    const made = make({ inFile: [at('write', 'method', 0, 1)] });
    const { content } = await made.run('file_outline', { path: 'src/a.ts' });
    expect(content).toContain('Names only');
  });
});

describe('tools/codeTools find_symbol waking the engine', () => {
  it('lets it load only files Karigar may read', async () => {
    const answers: boolean[] = [];
    const made = setup({
      'src/a.ts': 'x',
      '.env': 'x',
      'gen/b.ts': 'x',
      '.gitignore': 'gen\n',
    });
    const index: CodeIndexPort = {
      async symbols(_query, mayLoad) {
        for (const path of ['/ws/src/a.ts', '/ws/.env', '/ws/gen/b.ts', '/other/c.ts']) {
          answers.push(await mayLoad(path));
        }
        return [];
      },
      fileSymbols: async () => [],
      references: async () => [],
      files: async () => [],
    };
    codeTools(index).forEach((tool) => made.registry.register(tool));
    await made.run('find_symbol', { name: 'x' });
    expect(answers).toEqual([true, false, false, false]);
  });
});
