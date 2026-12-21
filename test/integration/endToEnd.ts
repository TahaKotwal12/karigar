/**
 * Ask, Act and Pipeline in a real VS Code, set up the way a person would set up a
 * local model. The model is the pretend one in fakeAi.ts, so nothing leaves this computer.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { makeWord } from '../../src/core/documents/writeWord';
import type { TestApi } from '../../src/extension';
import type { PipelineToWebview } from '../../webview/src/pipelineProtocol';
import type { Item, ToWebview } from '../../webview/src/protocol';
import { say, startFakeAi, startFakePlugin, use, type FakeAi } from './fakeAi';
import { test, waitFor } from './harness';

export interface Folder {
  api(): Promise<TestApi>;
  read(name: string): Promise<string | undefined>;
}

const setting = (key: string, value: unknown) =>
  vscode.workspace
    .getConfiguration('karigar')
    .update(key, value, vscode.ConfigurationTarget.Global);

let ai: FakeAi | undefined;

async function connect(): Promise<FakeAi> {
  if (ai) return ai;
  ai = await startFakeAi();
  await setting('demoMode', undefined);
  await setting('providers', [
    { id: 'local', presetId: 'lmstudio', baseUrl: ai.url, defaultModel: 'fake-model' },
  ]);
  await setting('models', {
    main: { providerId: 'local', model: 'fake-model', toolStrategy: 'native' },
  });
  await setting('roles', { default: 'main' });
  return ai;
}

const done = (summary: string) => use('attempt_completion', { summary });
const write = (path: string, content: string) => use('write_file', { path, content });

const textOf = (items: Item[]) => JSON.stringify(items);

/** The tool names the model was offered in a request. */
const offered = (request: string): string[] =>
  (JSON.parse(request) as { tools?: { function: { name: string } }[] }).tools?.map(
    (t) => t.function.name,
  ) ?? [];

export function endToEndTests(folder: Folder): void {
  test('answers a question in Ask mode, with no tool that can change files', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    await vscode.commands.executeCommand('karigar.newTask');
    assert.ok(chat.setMode('ask'));
    const before = model.asked.length;
    model.script([say('This folder holds one README file.')]);

    chat.receive({ type: 'send', text: 'What is in this folder?' });
    await waitFor('the answer', () => textOf(chat.items).includes('one README file'));
    await chat.idle();

    const tools = offered(model.asked[before] ?? '{}');
    assert.ok(tools.includes('read_file'), `offered: ${tools.join(', ')}`);
    assert.ok(!tools.includes('write_file'), 'Ask mode offered a write');
    assert.ok(!tools.includes('execute_command'), 'Ask mode offered a command');
    assert.equal(model.asked.length, before + 1, 'the answer did not end the reply');
  });

  test('edits a file in Act mode after approval', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    await vscode.commands.executeCommand('karigar.newTask');
    assert.ok(chat.setMode('act'));
    model.script([write('hello.txt', 'hello\n'), say('I wrote hello.txt.')]);

    chat.receive({ type: 'send', text: 'Create hello.txt' });
    const card = await waitFor('the write to ask', () =>
      chat.items.find(
        (i): i is Extract<Item, { kind: 'approval' }> =>
          i.kind === 'approval' && i.status === 'pending',
      ),
    );
    assert.equal(await folder.read('hello.txt'), undefined, 'written before approval');
    chat.receive({ type: 'decide', id: card.id, approved: true });
    await chat.idle();

    assert.equal(await folder.read('hello.txt'), 'hello\n');
    assert.ok(textOf(chat.items).includes('I wrote hello.txt.'));
    assert.equal(model.left(), 0);
  });

  test('keeps the undo point through a reply that only ran a command', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    model.script([
      use('execute_command', { command: 'node --version' }),
      say('Node is installed.'),
    ]);
    chat.receive({ type: 'send', text: 'Which Node is this?' });
    const card = await waitFor('the command to ask', () =>
      chat.items.find(
        (i): i is Extract<Item, { kind: 'approval' }> =>
          i.kind === 'approval' && i.status === 'pending',
      ),
    );
    chat.receive({ type: 'decide', id: card.id, approved: true });
    await chat.idle();
    // The next test still undoes the write from before this command.
    assert.equal(await folder.read('hello.txt'), 'hello\n');
  });

  test('undoes the last Act changes, asking before it deletes a new file', async () => {
    const { chat } = await folder.api();
    chat.receive({ type: 'undo' });
    const card = await waitFor('the delete to ask', () =>
      chat.items.find(
        (i): i is Extract<Item, { kind: 'approval' }> =>
          i.kind === 'approval' && i.status === 'pending',
      ),
    );
    assert.equal(card.what, 'delete');
    assert.equal(await folder.read('hello.txt'), 'hello\n', 'deleted before approval');
    chat.receive({ type: 'decide', id: card.id, approved: true });
    await chat.idle();

    await waitFor(
      'the file to be gone',
      async () => (await folder.read('hello.txt')) === undefined,
    );
    await waitFor('Karigar to say so', () => textOf(chat.items).includes('back to how'));
  });

  test('offers Undo after an edit and a command, in a chat that began in Ask', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    assert.ok(root);
    await vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(root, 'inventory.js'),
      Buffer.from('let count = 0;\n'),
    );
    await vscode.commands.executeCommand('karigar.newTask');
    const seen: ToWebview[] = [];
    const detach = chat.attach((message) => seen.push(message));
    const approveNext = async () => {
      const card = await waitFor('a question', () =>
        chat.items.find(
          (i): i is Extract<Item, { kind: 'approval' }> =>
            i.kind === 'approval' && i.status === 'pending',
        ),
      );
      chat.receive({ type: 'decide', id: card.id, approved: true });
    };
    try {
      assert.ok(chat.setMode('ask'));
      model.script([say('It counts things.')]);
      chat.receive({ type: 'send', text: 'What does inventory.js do?' });
      await waitFor('the answer', () => textOf(chat.items).includes('counts things'));
      await chat.idle();

      assert.ok(chat.setMode('act'));
      model.script([
        use('edit_file', {
          path: 'inventory.js',
          edits: [{ search: 'count = 0', replace: 'count = 1' }],
        }),
        use('execute_command', { command: 'node --version' }),
        say('Changed it.'),
      ]);
      chat.receive({ type: 'send', text: 'Make it start at 1' });
      await approveNext();
      await approveNext();
      await waitFor('the end', () => textOf(chat.items).includes('Changed it.'));
      await chat.idle();

      await waitFor('the chat to be free', () => {
        const message = seen.at(-1);
        return message?.type === 'running' && !message.running;
      });
      const status = seen.filter((m) => m.type === 'status').at(-1);
      assert.ok(
        status?.type === 'status' && status.canUndo,
        `no Undo offered. Chat: ${textOf(chat.items)}`,
      );
    } finally {
      detach();
    }
  });

  test('runs a whole pipeline: plan, tests, a failed try, a fix and a report', async () => {
    const { pipeline } = await folder.api();
    const model = await connect();
    const command = 'node test/sum.test.js';
    const plan = JSON.stringify({
      test_command: command,
      language: 'JavaScript',
      tasks: [
        {
          title: 'Add a sum function',
          description: 'Write sum(a, b) in src/sum.js.',
          done_when: ['sum(1, 2) returns 3'],
          files_hint: ['src/sum.js'],
        },
      ],
      risks: [],
    });
    const testFile =
      "const { sum } = require('../src/sum.js');\nif (sum(1, 2) !== 3) process.exit(1);\n";
    const wrong = 'exports.sum = (a, b) => a - b;\n';
    const right = 'exports.sum = (a, b) => a + b;\n';
    model.script([
      done(plan),
      done('FILES\n- src/sum.js'),
      write('test/sum.test.js', testFile),
      done('TESTS_WRITTEN: test/sum.test.js\nEXPECTED_FAILURES: sum is missing'),
      write('src/sum.js', wrong),
      done('DEV_DONE'),
      write('src/sum.js', right),
      done('DEV_DONE'),
      done('VERDICT: APPROVE'),
      done('Added sum.'),
    ]);

    const messages: PipelineToWebview[] = [];
    const answered = new Set<string>();
    const asked: string[] = [];
    // Answers every question the way a person pressing "yes" would.
    const detach = pipeline.attach((message) => {
      messages.push(message);
      if (message.type === 'pipeline_gate' && !answered.has(message.gateId)) {
        answered.add(message.gateId);
        asked.push(message.kind);
        const action = message.kind === 'accept_result' ? 'accept' : 'approve';
        setTimeout(() =>
          pipeline.receive({
            type: 'pipeline_answer',
            gateId: message.gateId,
            decision: { action },
          }),
        );
      }
      if (message.type !== 'pipeline_event') return;
      const event = message.event as { type: string; approval?: { id: string } };
      const id = event.approval?.id;
      if (event.type !== 'approval_requested' || !id) return;
      setTimeout(() => pipeline.receive({ type: 'pipeline_decide', id, approved: true }));
    });
    try {
      pipeline.receive({ type: 'pipeline_start', requirement: 'Add a sum function' });
      const last = await waitFor(
        `the run to end (asked: ${asked.join(', ')}; replies left: ${model.left()})`,
        () => {
          for (const m of [...messages].reverse()) {
            if (m.type === 'pipeline_run' && !m.active) return m.run;
          }
          return undefined;
        },
        45_000,
      );
      const notes = JSON.stringify(messages.filter((m) => m.type === 'pipeline_notice'));
      assert.equal(
        last.status,
        'completed',
        `${notes} ${JSON.stringify(last.warnings)} left: ${model.left()}`,
      );
      assert.equal(await folder.read('src/sum.js'), right);

      pipeline.receive({ type: 'pipeline_report', runId: last.id });
      const report = await waitFor('the proof report', () => {
        for (const m of messages) {
          if (m.type === 'pipeline_report') return m.report;
        }
        return undefined;
      });
      assert.equal(report.verdict, 'VERIFIED', report.verdictReason);
      assert.ok(report.tasks[0] && report.tasks[0].attempts >= 2, 'no retry happened');
      assert.equal(
        report.tasks[0].reviewer,
        'APPROVE',
        'the review is not in the report',
      );
      assert.ok(asked.includes('plan_approval'), 'the plan was not shown first');
    } finally {
      detach();
      await pipeline.idle();
    }
  });

  pictureTest(folder);
  documentTests(folder);

  test('closes the pretend AI', async () => {
    await ai?.close();
    await setting('providers', undefined);
    await setting('models', undefined);
    await setting('roles', undefined);
  });
}

/** Kept apart: it needs only the chat and the pretend AI. */
export function pictureTest(folder: Folder): void {
  test('sends an attached picture to the model', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    await vscode.commands.executeCommand('karigar.newTask');
    assert.ok(chat.setMode('ask'));
    const before = model.asked.length;
    model.script([say('It is a tiny picture.')]);
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

    chat.receive({
      type: 'send',
      text: 'What is this?',
      images: [{ name: 'shot.png', data: data.toString('base64') }],
    });
    await waitFor('the answer', () => textOf(chat.items).includes('tiny picture'));
    await chat.idle();

    const request = model.asked[before] ?? '';
    assert.ok(request.includes(`data:image/png;base64,${data.toString('base64')}`));
    assert.ok(textOf(chat.items).includes('shot.png'), 'the chat does not name it');
  });
}

/** Documents, with the PDF part exactly as it is built and shipped. */
export function documentTests(folder: Folder): void {
  test('sends the words of an attached Word file to the model', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    await vscode.commands.executeCommand('karigar.newTask');
    assert.ok(chat.setMode('ask'));
    const before = model.asked.length;
    model.script([say('It is about mangoes.')]);

    chat.receive({
      type: 'send',
      text: 'What is this about?',
      files: [
        {
          name: 'fruit.docx',
          data: Buffer.from(makeWord('Mango report')).toString('base64'),
        },
      ],
    });
    await waitFor('the answer', () => textOf(chat.items).includes('about mangoes'));
    await chat.idle();

    assert.ok((model.asked[before] ?? '').includes('Mango report'));
    assert.ok(textOf(chat.items).includes('fruit.docx'), 'the chat does not name it');
  });

  test('creates a PDF after approval, then reads it back', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    await vscode.commands.executeCommand('karigar.newTask');
    assert.ok(chat.setMode('act'));
    const before = model.asked.length;
    model.script([
      use('create_document', { path: 'report.pdf', content: '# Guava report' }),
      use('read_file', { path: 'report.pdf' }),
      say('The PDF is ready.'),
    ]);

    chat.receive({ type: 'send', text: 'Make a PDF report' });
    const card = await waitFor('the document to ask', () =>
      chat.items.find(
        (i): i is Extract<Item, { kind: 'approval' }> =>
          i.kind === 'approval' && i.status === 'pending',
      ),
    );
    chat.receive({ type: 'decide', id: card.id, approved: true });
    await chat.idle();

    assert.ok(textOf(chat.items).includes('The PDF is ready.'));
    assert.ok((model.asked[before + 2] ?? '').includes('1 | ## Page 1'), 'not read back');
  });

  test('uses a plug-in server tool in Act mode, after approval', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    const plugin = await startFakePlugin();
    try {
      await setting('mcpServers', [{ name: 'demo', url: plugin.url }]);
      await vscode.commands.executeCommand('karigar.newTask');
      assert.ok(chat.setMode('act'));
      const before = model.asked.length;
      model.script([use('mcp__demo__hello', {}), say('The plug-in answered.')]);

      chat.receive({ type: 'send', text: 'Ask the plug-in' });
      const card = await waitFor('the plug-in call to ask', () =>
        chat.items.find(
          (i): i is Extract<Item, { kind: 'approval' }> =>
            i.kind === 'approval' && i.status === 'pending',
        ),
      );
      assert.equal(plugin.calls.length, 0, 'called before approval');
      chat.receive({ type: 'decide', id: card.id, approved: true });
      await chat.idle();

      assert.ok(offered(model.asked[before] ?? '{}').includes('mcp__demo__hello'));
      assert.ok((model.asked[before + 1] ?? '').includes('Papaya from the plug-in'));
      assert.equal(plugin.calls.length, 1);
    } finally {
      await setting('mcpServers', undefined);
      await plugin.close();
    }
  });

  test('finds a function when no code file was ever opened', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    const file = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0]!.uri,
      'src',
      'ledger.ts',
    );
    await vscode.workspace.fs.writeFile(
      file,
      Buffer.from('export function settleLedger() {}\nsettleLedger();\n'),
    );
    try {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('karigar.newTask');
      assert.ok(chat.setMode('ask'));
      const before = model.asked.length;
      model.script([
        use('find_symbol', { name: 'settleLedger', uses: true }),
        say('I found the function.'),
      ]);

      chat.receive({ type: 'send', text: 'Where is it?' });
      await waitFor('the answer', () =>
        textOf(chat.items).includes('I found the function.'),
      );
      await chat.idle();

      const result = model.asked[before + 1] ?? '';
      assert.ok(!result.includes('This is a text search'), 'the engine stayed asleep');
      assert.ok(result.includes('function settleLedger'), 'not found');
      assert.ok(result.includes('ledger.ts:2'), 'no use found');
    } finally {
      await vscode.workspace.fs.delete(file);
    }
  });

  test('reads the editor problems and fixes highlighted code', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    const file = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0]!.uri,
      'broken.js',
    );
    await vscode.workspace.fs.writeFile(file, Buffer.from('const papaya = ;\n'));
    const marks = vscode.languages.createDiagnosticCollection('karigar-test');
    marks.set(file, [
      new vscode.Diagnostic(new vscode.Range(0, 15, 0, 16), 'Guava is missing'),
    ]);
    try {
      const editor = await vscode.window.showTextDocument(file);
      editor.selection = new vscode.Selection(0, 0, 0, 5);
      await vscode.commands.executeCommand('karigar.newTask');
      const before = model.asked.length;
      model.script([use('get_problems', {}), say('I looked at the problem.')]);

      await vscode.commands.executeCommand('karigar.fixThis');
      await waitFor('the answer', () =>
        textOf(chat.items).includes('I looked at the problem.'),
      );
      await chat.idle();

      assert.ok((model.asked[before] ?? '').includes('const papaya'), 'no code sent');
      assert.ok((model.asked[before] ?? '').includes('Guava is missing'));
      assert.ok((model.asked[before + 1] ?? '').includes('broken.js:1:16 error'));
    } finally {
      marks.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.workspace.fs.delete(file);
    }
  });

  test('shows who uses a function when a change to it asks for approval', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    const root = vscode.workspace.workspaceFolders![0]!.uri;
    const lib = vscode.Uri.joinPath(root, 'src', 'lib.ts');
    const user = vscode.Uri.joinPath(root, 'src', 'user.ts');
    const text = (code: string) => Buffer.from(code);
    await vscode.workspace.fs.writeFile(
      lib,
      text('export function settleLedger(n: number) {\n  return n + 1;\n}\n'),
    );
    await vscode.workspace.fs.writeFile(
      user,
      text(
        "import { settleLedger } from './lib';\nexport const total = settleLedger(1) + settleLedger(2);\n",
      ),
    );
    try {
      // A language engine reads a project once files of it are open.
      await vscode.window.showTextDocument(user);
      await vscode.window.showTextDocument(lib);
      await vscode.commands.executeCommand('karigar.newTask');
      assert.ok(chat.setMode('act'));
      model.script([
        write(
          'src/lib.ts',
          'export function settleLedger(n: number) {\n  return n + 2;\n}\n',
        ),
        say('I looked at the change.'),
      ]);

      chat.receive({ type: 'send', text: 'Change settleLedger' });
      const card = await waitFor('the write to ask', () =>
        chat.items.find(
          (i): i is Extract<Item, { kind: 'approval' }> =>
            i.kind === 'approval' && i.status === 'pending',
        ),
      );
      const [thing] = card.impact?.items ?? [];
      assert.equal(thing?.name, 'settleLedger', 'no list of uses on the card');
      assert.ok((thing?.total ?? 0) >= 2, 'the uses were not found');
      assert.ok(
        thing?.places.some((place) => place.startsWith('src/user.ts:')),
        'the user file is not listed',
      );
      chat.receive({ type: 'decide', id: card.id, approved: false });
      await chat.idle();
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.workspace.fs.delete(lib);
      await vscode.workspace.fs.delete(user);
    }
  });

  test('outlines a file and shows the shape of the project', async () => {
    const { chat } = await folder.api();
    const model = await connect();
    const file = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0]!.uri,
      'trade.js',
    );
    await vscode.workspace.fs.writeFile(
      file,
      Buffer.from('class Ledger {\n  settleTrade() {}\n}\n'),
    );
    try {
      await vscode.commands.executeCommand('karigar.newTask');
      assert.ok(chat.setMode('ask'));
      const before = model.asked.length;
      model.script([
        use('file_outline', { path: 'trade.js' }),
        use('project_overview', {}),
        say('I looked around.'),
      ]);

      chat.receive({ type: 'send', text: 'Look around' });
      await waitFor('the answer', () => textOf(chat.items).includes('I looked around.'));
      await chat.idle();

      assert.ok((model.asked[before + 1] ?? '').includes('settleTrade'), 'no outline');
      assert.ok((model.asked[before + 2] ?? '').includes('Kinds of file'), 'no overview');
    } finally {
      await vscode.workspace.fs.delete(file);
    }
  });
}
