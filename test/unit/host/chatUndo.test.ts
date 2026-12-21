import { describe, expect, it, vi } from 'vitest';
import { CHECKPOINT_FAILED } from '../../../src/core/checkpoints/shadowGit';
import type { AgentEvent } from '../../../src/core/types';
import {
  ChatController,
  type Agent,
  type CreateAgent,
} from '../../../src/host/controller';
import type { ToWebview } from '../../../webview/src/protocol';

const saved = (checkpointId: string): AgentEvent => ({
  type: 'checkpoint_created',
  checkpointId,
  label: 'before write_file',
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function chat(replies: AgentEvent[][], trusted = () => true, pipelineBusy = () => false) {
  const restore = vi.fn<NonNullable<Agent['restore']>>(async () => ({ kept: [] }));
  const changedSince = vi.fn<NonNullable<Agent['changedSince']>>(async () => true);
  const create: CreateAgent = (emit) => ({
    run: async () => replies.shift()?.forEach(emit),
    restore,
    changedSince,
  });
  const sent: ToWebview[] = [];
  const controller = new ChatController(create, { trusted, pipelineBusy });
  controller.attach((message) => sent.push(message));
  const send = async (text = 'go') => {
    controller.receive({ type: 'send', text });
    await settle();
  };
  const undo = async () => {
    controller.receive({ type: 'undo' });
    await settle();
  };
  const canUndo = () =>
    sent.flatMap((m) => (m.type === 'status' || m.type === 'state' ? [m] : [])).at(-1)
      ?.canUndo ?? false;
  const said = () => JSON.stringify(controller.items);
  return { controller, restore, changedSince, send, undo, canUndo, said };
}

describe('ChatController undo', () => {
  it('goes back to before the first change of the last reply', async () => {
    const t = chat([[saved('aaaaaaa'), saved('bbbbbbb')]]);
    await t.send();
    expect(t.canUndo()).toBe(true);

    await t.undo();

    expect(t.restore).toHaveBeenCalledOnce();
    expect(t.restore.mock.calls[0]?.[0]).toBe('aaaaaaa');
    expect(t.canUndo()).toBe(false);
    expect(t.said()).toContain('back to how they were');
  });

  it('offers nothing when no file was changed', async () => {
    const t = chat([[]]);
    await t.send();

    await t.undo();

    expect(t.canUndo()).toBe(false);
    expect(t.restore).not.toHaveBeenCalled();
  });

  it('keeps the offer through a reply that changed nothing', async () => {
    const t = chat([[saved('aaaaaaa')], [], [saved('ccccccc')]]);
    await t.send();
    await t.send('thanks');
    expect(t.canUndo()).toBe(true);
    await t.send('more');

    await t.undo();

    expect(t.restore.mock.calls[0]?.[0]).toBe('ccccccc');
  });

  it('keeps the earlier point after a reply that only ran a command', async () => {
    const t = chat([[saved('aaaaaaa')], [saved('bbbbbbb')]]);
    await t.send();
    t.changedSince.mockResolvedValueOnce(false);
    await t.send('run the tests');

    await t.undo();

    expect(t.changedSince).toHaveBeenLastCalledWith('bbbbbbb');
    expect(t.restore.mock.calls[0]?.[0]).toBe('aaaaaaa');
  });

  it('withdraws the offer when a change could not get a restore point', async () => {
    const failed: AgentEvent = {
      type: 'warning',
      message: CHECKPOINT_FAILED,
    };
    const t = chat([[saved('aaaaaaa')], [failed]]);
    await t.send();
    await t.send('more');

    await t.undo();

    expect(t.canUndo()).toBe(false);
    expect(t.restore).not.toHaveBeenCalled();
  });

  it('refuses while a pipeline run is working in the folder', async () => {
    let busy = false;
    const t = chat([[saved('aaaaaaa')]], undefined, () => busy);
    await t.send();
    busy = true;

    await t.undo();

    expect(t.restore).not.toHaveBeenCalled();
    expect(t.said()).toContain('pipeline run is working');
  });

  it('says it is undoing while it does, and refuses a new message', async () => {
    const t = chat([[saved('aaaaaaa')]]);
    let finish = () => {};
    t.restore.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ kept: [] }))),
    );
    await t.send();

    await t.undo();
    expect(t.controller.undoing).toBe(true);
    await t.send('meanwhile');
    expect(t.said()).not.toContain('meanwhile');
    finish();
    await t.controller.idle();
    await settle();

    expect(t.controller.undoing).toBe(false);
  });

  it('is free for the next message as soon as idle() says so', async () => {
    const t = chat([[saved('aaaaaaa')], []]);
    t.changedSince.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(true), 20)),
    );
    t.controller.receive({ type: 'send', text: 'one' });

    await t.controller.idle();
    await t.send('two');

    expect(t.said()).not.toContain('still working');
  });

  it('withdraws the offer when it cannot tell what changed', async () => {
    const t = chat([[saved('aaaaaaa')], [saved('bbbbbbb')]]);
    await t.send();
    t.changedSince.mockRejectedValueOnce(new Error('git broke'));

    await t.send('more');

    expect(t.canUndo()).toBe(false);
  });

  it('forgets it in a new chat', async () => {
    const t = chat([[saved('aaaaaaa')]]);
    await t.send();

    t.controller.receive({ type: 'new_chat' });
    await t.undo();

    expect(t.canUndo()).toBe(false);
    expect(t.restore).not.toHaveBeenCalled();
  });

  it('names the files it left alone', async () => {
    const t = chat([[saved('aaaaaaa')]]);
    t.restore.mockResolvedValueOnce({ kept: ['new.txt'] });
    await t.send();

    await t.undo();

    expect(t.said()).toContain('new.txt');
  });

  it('says so, and keeps the offer, when going back fails', async () => {
    const t = chat([[saved('aaaaaaa')]]);
    t.restore.mockRejectedValueOnce(new Error('git broke'));
    await t.send();

    await t.undo();

    expect(t.said()).toContain('could not be undone');
    expect(t.canUndo()).toBe(true);
  });

  it('does not change files in a folder that is no longer trusted', async () => {
    let trusted = true;
    const t = chat([[saved('aaaaaaa')]], () => trusted);
    await t.send();
    trusted = false;

    await t.undo();

    expect(t.restore).not.toHaveBeenCalled();
  });
});
