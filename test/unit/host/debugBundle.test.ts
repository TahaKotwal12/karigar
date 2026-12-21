import { describe, expect, it } from 'vitest';
import { createRedactor, redact } from '../../../src/core/safety/redact';
import {
  collectBundle,
  exportDebugBundle,
  type BundleSources,
  type BundleUi,
} from '../../../src/host/debugBundle';

function ui(extra: Partial<BundleUi> = {}) {
  const done: string[] = [];
  const saved: [string, string][] = [];
  let shown = '';
  const made: BundleUi = {
    async preview(text) {
      done.push('preview');
      shown = text;
      return () => shown;
    },
    async confirm() {
      done.push('confirm');
      return true;
    },
    async pickFile() {
      return '/tmp/karigar-debug.json';
    },
    async save(path, text) {
      saved.push([path, text]);
    },
    tell: (text) => done.push(text),
    ...extra,
  };
  return { ui: made, done, saved, edit: (text: string) => (shown = text) };
}

describe('collect debug bundle', () => {
  const KEY = 'plain-looking-saved-key-12345';
  const sources = (extra: Partial<BundleSources> = {}): BundleSources => {
    let hide = redact;
    const settings: Record<string, unknown> = { testCommand: `run --auth ${KEY}` };
    return {
      versions: { karigar: '1' },
      settings: { get: (key) => settings[key], update: async () => {} },
      learnKeys: async () => void (hide = createRedactor([KEY])),
      lastChat: async () => [{ type: 'run_started' }],
      lastRun: async () => undefined,
      logs: () => [`early line with ${KEY}`],
      home: '/home/dana',
      redact: (text) => hide(text),
      log: () => {},
      ...extra,
    };
  };

  it('learns the saved keys first, so even a plain-looking one is hidden', async () => {
    const text = await collectBundle(sources());

    expect(text).toContain('run --auth');
    expect(text).not.toContain(KEY);
  });

  it('is still made when the chat, the run or the key store cannot be read', async () => {
    const broken = async () => {
      throw new Error('damaged');
    };
    const problems: unknown[] = [];

    const text = await collectBundle(
      sources({
        lastChat: broken,
        lastRun: broken,
        learnKeys: broken,
        log: (error) => problems.push(error),
      }),
    );

    expect(JSON.parse(text).lastChat).toBeNull();
    expect(problems).toHaveLength(3);
  });
});

describe('export debug bundle', () => {
  it('shows the content before it asks to save it', async () => {
    const world = ui();

    await exportDebugBundle(async () => 'the bundle', world.ui);

    expect(world.done.slice(0, 2)).toEqual(['preview', 'confirm']);
    expect(world.saved).toEqual([['/tmp/karigar-debug.json', 'the bundle']]);
  });

  it('saves what is in the preview, so the person can delete parts first', async () => {
    const world = ui();
    world.ui.confirm = async () => {
      world.edit('trimmed by the person');
      return true;
    };

    await exportDebugBundle(async () => 'the bundle', world.ui);

    expect(world.saved[0]?.[1]).toBe('trimmed by the person');
  });

  it.each([
    ['the person says no', { confirm: async () => false }],
    ['no file is picked', { pickFile: async () => undefined }],
  ])('saves nothing when %s', async (_why, extra) => {
    const world = ui(extra);

    await exportDebugBundle(async () => 'the bundle', world.ui);

    expect(world.saved).toEqual([]);
  });

  it('saves nothing when the preview was closed', async () => {
    const world = ui({ preview: async () => () => undefined });

    await exportDebugBundle(async () => 'the bundle', world.ui);

    expect(world.saved).toEqual([]);
    expect(world.done.join()).toContain('closed');
  });

  it('says so, without the details, when something fails', async () => {
    const world = ui();
    const problems: unknown[] = [];

    await exportDebugBundle(
      async () => {
        throw new Error('disk detail');
      },
      world.ui,
      (error) => problems.push(error),
    );

    expect(world.done.join()).toContain('could not be made');
    expect(world.done.join()).not.toContain('disk detail');
    expect(problems).toHaveLength(1);
  });
});
