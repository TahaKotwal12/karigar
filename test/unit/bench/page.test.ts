import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getFileInfo } from 'prettier';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../bench/cli';
import { readRuns, renderPage } from '../../../bench/page';
import { loadTasks } from '../../../bench/task';

const tasks = loadTasks('bench/tasks');

const result = (task: string, passed: boolean) => ({
  task,
  language: 'python',
  passed,
  status: 'completed',
  seconds: 12.5,
  tokensIn: 100,
  tokensOut: 20,
  replies: 3,
  toolCalls: 4,
  toolErrors: 1,
  editCalls: 2,
  editErrors: 1,
  retries: 1,
  tamperWarnings: 0,
  tampered: [],
  problems: ['secret-looking note that must stay off the page'],
});
const saved = (over: object = {}) => ({
  date: '2026-12-10T09-30-00-000Z',
  provider: 'ollama',
  model: 'qwen3:8b',
  mode: 'act',
  version: 'abc1234',
  tools: 'native',
  taskCount: 10,
  results: [result('py-add-function', true), result('ts-parser', false)],
  ...over,
});

let tmp: string;
let results: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'karigar-page-'));
  results = join(tmp, 'bench', 'results');
  mkdirSync(results, { recursive: true });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const put = (name: string, value: unknown) =>
  writeFileSync(join(results, name), JSON.stringify(value));

describe('bench results page', () => {
  it('matches the committed page, so it is never stale or hand-edited', () => {
    const committed = readFileSync('docs/BENCH_RESULTS.md', 'utf8');

    // If this fails: npm run bench -- --page
    expect(committed).toBe(renderPage(readRuns('bench/results'), tasks));
  });

  it('keeps committed result files out of the formatting check', async () => {
    const info = await getFileInfo('bench/results/a-real-run.json', {
      ignorePath: '.prettierignore',
    });

    expect(info.ignored).toBe(true);
  });

  it('says there are no real runs yet, and lists the tasks', () => {
    const page = renderPage([], tasks);

    expect(page).toContain('No real runs yet');
    for (const task of tasks) expect(page).toContain(`| ${task.id} |`);
  });

  it('adds up one run and shows each of its tasks', () => {
    put('a.json', saved());

    const page = renderPage(readRuns(results), tasks);

    expect(page).toContain(
      '| 2026-12-10 09:30 | abc1234 | ollama | qwen3:8b | act | native | 2 of 10 | 1 of 2 | 240 | 25 | 2 | 2 of 8 | 2 of 4 | 0 |',
    );
    expect(page).toContain('| py-add-function | PASS | completed | 120 | 12.5 |');
    expect(page).toContain('| ts-parser | FAIL | completed |');
    expect(page).not.toContain('secret-looking');
  });

  it('lists runs oldest first and leaves out scripted practice runs', () => {
    put('b.json', saved({ date: '2026-12-11T08-00-00-000Z', model: 'later' }));
    put('a.json', saved({ model: 'earlier' }));
    put('c.local.json', saved({ model: 'practice' }));
    put('d.json', saved({ provider: 'fake', model: 'fake' }));
    writeFileSync(join(results, 'notes.txt'), 'x');

    const runs = readRuns(results);

    expect(runs.map((run) => run.model)).toEqual(['earlier', 'later']);
  });

  it('still reads a result saved without a version', () => {
    put('a.json', saved({ version: undefined }));

    expect(renderPage(readRuns(results), tasks)).toContain('| unknown | ollama |');
  });

  it('says so when a result did not record how tools were asked for', () => {
    put('a.json', saved({ tools: undefined }));

    expect(renderPage(readRuns(results), tasks)).toContain('| act | not recorded |');
  });

  it('keeps a model name from breaking the table', () => {
    put('a.json', saved({ model: 'a|b\n<img src=x>' }));

    const page = renderPage(readRuns(results), tasks);

    expect(page).toContain('| a\\|b &lt;img src=x&gt; |');
  });

  it('has nothing to read when there is no results folder', () => {
    expect(readRuns(join(tmp, 'nowhere'))).toEqual([]);
  });

  it.each(['not json', '{"date": 1}'])('names a result file holding %j', (text) => {
    writeFileSync(join(results, 'bad.json'), text);

    expect(() => readRuns(results)).toThrow(/bad\.json/);
  });
});

describe('npm run bench and the results page', () => {
  const root = () => join(tmp, 'bench');
  const page = () => readFileSync(join(tmp, 'docs', 'BENCH_RESULTS.md'), 'utf8');
  beforeEach(() => {
    cpSync('bench/tasks', join(root(), 'tasks'), { recursive: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rewrites the page from the saved results with --page', async () => {
    put('a.json', saved());

    expect(await main(['--page'], root())).toBe(0);

    expect(page()).toContain('qwen3:8b');
  });

  /** A real run against a stand-in on this computer that refuses every request. */
  async function standIn(extra: string[] = [], models?: object) {
    let requests = 0;
    const server = createServer((request, response) => {
      requests++;
      if (models && request.url?.endsWith('/models')) {
        response.writeHead(200).end(JSON.stringify(models));
        return;
      }
      response.writeHead(400).end('no');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const args = ['--provider', 'ollama', '--model', 'stand-in', '--base-url', url];
    try {
      const all = [...args, ...extra, '--task', 'py-add-function'];
      const code = await main(all, root());
      return { code, requests };
    } finally {
      server.close();
    }
  }

  it('updates the page after a real run', async () => {
    await standIn();

    expect(page()).toContain('| ollama | stand-in | act | xml | 1 of 10 | 0 of 1 |');
    // This temp folder is not a git repository.
    expect(readRuns(results)[0]?.version).toBe('unknown');
  });

  it('saves the way of asking for tools that the command line chose', async () => {
    // "auto" would mean xml for this provider.
    await standIn(['--tools', 'native']);

    expect(readRuns(results)[0]?.tools).toBe('native');
  });

  it('learns what a model can do from its list, as the extension does', async () => {
    const models = { data: [{ id: 'stand-in', supported_parameters: ['tools'] }] };

    await standIn([], models);

    expect(readRuns(results)[0]?.tools).toBe('native');
  });

  it('refuses a real run over a broken old result before using the model', async () => {
    writeFileSync(join(results, 'old.json'), '<<<<<<< merge conflict');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await standIn()).toEqual({ code: 2, requests: 0 });

    expect(error.mock.calls.join()).toContain('old.json');
  });

  it('finishes a real run and warns when the page cannot be written', async () => {
    // A folder where the page should be.
    mkdirSync(join(tmp, 'docs', 'BENCH_RESULTS.md'), { recursive: true });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect((await standIn()).code).toBe(0);

    expect(error.mock.calls.join()).toContain('--page');
    expect(readRuns(results)).toHaveLength(1);
  });

  it('leaves the page alone for a practice run', async () => {
    await main(['--fake', '--task', 'py-add-function'], root());

    expect(() => page()).toThrow();
  });
});
