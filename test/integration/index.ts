/**
 * Runs inside a real VS Code (see scripts/integration.mjs). The model is the
 * scripted demo one, so nothing leaves this computer.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { newId } from '../../src/core/ids';
import { hasTab } from '../../src/host/tabs';
import type { TestApi } from '../../src/extension';
import type { PipelineToWebview } from '../../webview/src/pipelineProtocol';
import type { Item } from '../../webview/src/protocol';
import { endToEndTests } from './endToEnd';
import { runAll, say, test, waitFor } from './harness';

const extension = () => {
  const found = vscode.extensions.all.find((e) => e.packageJSON.name === 'karigar');
  assert.ok(found, 'the extension was not found');
  return found as vscode.Extension<TestApi>;
};
const api = async () => {
  const exports = await extension().activate();
  assert.ok(exports, 'no test API: VS Code is not in test mode');
  return exports;
};
const folder = () => {
  const first = vscode.workspace.workspaceFolders?.[0];
  assert.ok(first, 'no folder is open');
  return first.uri;
};
const file = (name: string) => vscode.Uri.joinPath(folder(), name);
const read = async (name: string) => {
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(file(name)));
  } catch {
    return undefined;
  }
};
const write = (name: string, text: string) =>
  vscode.workspace.fs.writeFile(file(name), new TextEncoder().encode(text));

type Approval = Extract<Item, { kind: 'approval' }>;
const pendingCard = (items: Item[]) =>
  items.find((i): i is Approval => i.kind === 'approval' && i.status === 'pending');

test('activates', async () => {
  // Only a first activation can be timed.
  assert.equal(extension().isActive, false, 'something activated it already');
  const before = performance.now();
  await api();
  const took = Math.round(performance.now() - before);

  say(`       (activation took ${took} ms)`);
  assert.equal(extension().isActive, true);
  // The budget is 200 ms (`npm run perf`); a busy CI machine gets much more room.
  assert.ok(took < 2_000, `activation took ${took} ms`);
});

test('offers its commands', async () => {
  await api();
  const commands = await vscode.commands.getCommands(true);
  const declared: { command: string }[] = extension().packageJSON.contributes.commands;

  for (const { command } of declared) {
    // The demo pipeline exists only while developing (F5).
    if (command === 'karigar.demoPipeline') continue;
    assert.ok(commands.includes(command), `${command} is not registered`);
  }
});

test('runs its New Task command', async () => {
  const { chat } = await api();
  chat.receive({ type: 'send', text: '/help' });
  await waitFor('something in the chat', () => chat.items.length > 0);

  await vscode.commands.executeCommand('karigar.newTask');

  await waitFor('an empty chat', () => chat.items.length === 0);
});

test('shows its view, and the page in it starts', async () => {
  const { chat, view } = await api();
  const heard: string[] = [];
  const receive = chat.receive.bind(chat);
  chat.receive = (data) => {
    heard.push((data as { type: string }).type);
    receive(data);
  };
  try {
    await vscode.commands.executeCommand('karigar.chatView.focus');

    await waitFor('the view to appear', () => view.visible);
    // Sent by the page's own script: the built webview really runs.
    await waitFor('the page to say it is ready', () => heard.includes('ready'));
  } finally {
    chat.receive = receive;
  }
});

test('writes a file only after it is approved', async () => {
  const { chat } = await api();
  await vscode.workspace
    .getConfiguration('karigar')
    .update('demoMode', true, vscode.ConfigurationTarget.Global);

  chat.receive({ type: 'send', text: 'Show me the demo' });
  const card = await waitFor('the write to ask', () => pendingCard(chat.items));

  assert.equal(card.what, 'write');
  assert.equal(await read('karigar-demo.ts'), undefined, 'written before approval');
  chat.receive({ type: 'decide', id: card.id, approved: true });

  const command = await waitFor('the command to ask', () => {
    const next = pendingCard(chat.items);
    return next && next.id !== card.id && next;
  });
  assert.equal(await read('karigar-demo.ts'), 'export const demo = true;\n');
  chat.receive({ type: 'decide', id: command.id, approved: false });
  await chat.idle();
});

test('shows a debug bundle, without file contents, before saving it', async () => {
  // Not awaited: the command then waits for the person to press Save.
  void vscode.commands.executeCommand('karigar.exportDebugBundle');
  const shown = await waitFor('the bundle to open', () =>
    vscode.workspace.textDocuments.find(
      (d) => d.isUntitled && d.getText().includes('Karigar debug bundle'),
    ),
  );
  const bundle = JSON.parse(shown.getText()) as {
    versions: { karigar: string };
    logs: string[];
    lastChat: { events: { tool?: string }[] };
  };

  assert.ok(bundle.versions.karigar);
  assert.ok(bundle.logs.some((line) => line.includes('started')));
  assert.ok(bundle.lastChat.events.some((e) => e.tool === 'write_file'));
  assert.ok(!shown.getText().includes('export const demo'), 'file text is in it');
  // Closing the preview is how the person says no, so Karigar must notice it.
  // The document exists a moment before VS Code has drawn its tab.
  await waitFor('the preview to be on screen', () => hasTab(shown.uri));
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await waitFor('the preview to be gone', () => !hasTab(shown.uri));
});

test('restores a checkpoint, asking before it deletes a newer file', async () => {
  const { pipeline, snapshot } = await api();
  const messages: PipelineToWebview[] = [];
  const detach = pipeline.attach((message) => messages.push(message));
  try {
    await write('notes.txt', 'before\n');
    const checkpoint = await snapshot('before the change');
    assert.ok(checkpoint, 'no checkpoint was taken: is git installed?');
    await write('notes.txt', 'after\n');
    await write('added.txt', 'new\n');
    const run = {
      id: newId(),
      requirement: 'restore',
      status: 'stopped' as const,
      warnings: [],
      checkpoints: [checkpoint],
      startedAt: Date.now(),
      finishedAt: Date.now(),
    };
    await pipeline.store.save(run);

    pipeline.receive({
      type: 'pipeline_restore',
      runId: run.id,
      checkpointId: checkpoint,
    });
    const ask = await waitFor('the restore to ask', () => {
      for (const message of messages) {
        if (message.type !== 'pipeline_event') continue;
        // The view's shape of an event is loose; these are the fields used here.
        const event = message.event as {
          type: string;
          approval?: { id: string; what: string; path: string };
        };
        if (event.type === 'approval_requested') return event.approval;
      }
      return undefined;
    });
    assert.equal(ask.what, 'delete');
    assert.equal(ask.path, 'added.txt');
    assert.equal(await read('added.txt'), 'new\n', 'deleted before approval');
    pipeline.receive({ type: 'pipeline_decide', id: ask.id, approved: true });

    // Said only when the whole restore went through, so nothing is cut off below.
    await waitFor('Karigar to say it is done', () =>
      messages.some((m) => m.type === 'pipeline_notice' && m.level === 'info'),
    );
    assert.equal(await read('notes.txt'), 'before\n');
    assert.equal(await read('added.txt'), undefined, 'the newer file is still there');
  } finally {
    detach();
  }
});

endToEndTests({ api, read });

export const run = runAll;
