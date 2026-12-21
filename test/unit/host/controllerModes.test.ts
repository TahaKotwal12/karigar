import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../../src/core/types';
import {
  ChatController,
  type Agent,
  type CreateAgent,
} from '../../../src/host/controller';
import type { ToWebview } from '../../../webview/src/protocol';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** An agent that records the mode it was given before each message. */
function setup(options: { trusted?: boolean } = {}) {
  const state = { trusted: options.trusted ?? true };
  const modes: Array<'ask' | 'act'> = [];
  let release: (() => void) | undefined;
  const create: CreateAgent = (emit: (event: AgentEvent) => void): Agent => ({
    setMode: (mode) => void modes.push(mode),
    async run(input) {
      if (input === 'slow') await new Promise<void>((resolve) => (release = resolve));
      emit({ type: 'message_start', messageId: input, role: 'user' });
      emit({ type: 'text_delta', messageId: input, text: input });
    },
  });
  const sent: ToWebview[] = [];
  const controller = new ChatController(create, { trusted: () => state.trusted });
  controller.attach((message) => sent.push(message));
  let heard = 0;
  controller.onStatus(() => heard++);
  const status = () => {
    const last = sent.filter((m) => m.type === 'status' || m.type === 'state').at(-1);
    return last && 'mode' in last
      ? { mode: last.mode, trusted: last.trusted }
      : undefined;
  };
  const notices = () => controller.items.filter((item) => item.kind === 'notice');
  const hints = () => sent.filter((m) => m.type === 'mode_hint');
  return {
    controller,
    state,
    modes,
    sent,
    status,
    notices,
    hints,
    heard: () => heard,
    release: () => release?.(),
  };
}

describe('ChatController modes', () => {
  it('starts in Act and says so in the status', () => {
    const t = setup();
    expect(t.controller.mode).toBe('act');
    t.controller.receive({ type: 'ready' });
    expect(t.status()).toEqual({ mode: 'act', trusted: true });
  });

  it('switches to Ask, tells the agent before the next message, and shows it', async () => {
    const t = setup();
    t.controller.receive({ type: 'set_mode', mode: 'ask' });
    expect(t.status()).toEqual({ mode: 'ask', trusted: true });
    t.controller.receive({ type: 'send', text: 'hello' });
    await settle();
    expect(t.modes.at(-1)).toBe('ask');
    expect(t.heard()).toBeGreaterThan(0);
  });

  it('switches to Pipeline without changing what the single agent may do', () => {
    const t = setup();
    t.controller.receive({ type: 'set_mode', mode: 'ask' });
    t.controller.receive({ type: 'set_mode', mode: 'pipeline' });
    expect(t.status()?.mode).toBe('pipeline');
    t.controller.receive({ type: 'set_mode', mode: 'act' });
    expect(t.controller.mode).toBe('act');
  });

  it('refuses to switch between Ask and Act while a run is going', async () => {
    const t = setup();
    t.controller.receive({ type: 'send', text: 'slow' });
    await settle();
    t.controller.receive({ type: 'set_mode', mode: 'ask' });
    expect(t.controller.mode).toBe('act');
    expect(t.notices()[0]).toMatchObject({ level: 'warning' });
    // Only the call before the run; none came from the refused switch.
    expect(t.modes).toEqual(['act']);
    t.release();
    await settle();
  });
});

describe('ChatController and Workspace Trust', () => {
  it('shows only Ask in an untrusted folder', () => {
    const t = setup({ trusted: false });
    t.controller.receive({ type: 'ready' });
    expect(t.status()).toEqual({ mode: 'ask', trusted: false });
  });

  it.each(['act', 'pipeline'] as const)('refuses %s in an untrusted folder', (mode) => {
    const t = setup({ trusted: false });
    t.controller.receive({ type: 'set_mode', mode });
    expect(t.controller.mode).toBe('ask');
    expect(t.notices()[0]).toMatchObject({ level: 'warning' });
    expect(JSON.stringify(t.notices())).toContain('not trusted');
  });

  it('gives the agent Ask, even when Act was chosen before trust was lost', async () => {
    const t = setup();
    t.controller.receive({ type: 'set_mode', mode: 'act' });
    t.state.trusted = false;
    t.controller.receive({ type: 'send', text: 'hello' });
    await settle();
    expect(t.modes.at(-1)).toBe('ask');
  });

  it('opens Act again when the folder is trusted later', () => {
    const t = setup({ trusted: false });
    expect(t.controller.mode).toBe('ask');
    t.state.trusted = true;
    t.controller.refreshTrust();
    expect(t.controller.mode).toBe('act');
    expect(t.status()).toEqual({ mode: 'act', trusted: true });
    expect(t.heard()).toBeGreaterThan(0);
    expect(t.modes.at(-1)).toBe('act');
  });
});

describe('ChatController Pipeline hint', () => {
  const big = 'Add a login page with tests';

  it('suggests the Pipeline for a big request', () => {
    const t = setup();
    t.controller.receive({ type: 'suggest_mode', n: 1, text: big });
    expect(t.hints()[0]).toMatchObject({ n: 1 });
    expect(t.hints()[0]?.reason).toContain('Pipeline');
  });

  it('says nothing for a small request', () => {
    const t = setup();
    t.controller.receive({
      type: 'suggest_mode',
      n: 2,
      text: 'Fix a typo in the README',
    });
    expect(t.hints()[0]).toEqual({ type: 'mode_hint', n: 2 });
  });

  it('says nothing when already in Pipeline or when the folder is untrusted', () => {
    const t = setup();
    t.controller.receive({ type: 'set_mode', mode: 'pipeline' });
    t.controller.receive({ type: 'suggest_mode', n: 3, text: big });
    const u = setup({ trusted: false });
    u.controller.receive({ type: 'suggest_mode', n: 4, text: big });
    expect(t.hints()[0]?.reason).toBeUndefined();
    expect(u.hints()[0]?.reason).toBeUndefined();
  });
});
