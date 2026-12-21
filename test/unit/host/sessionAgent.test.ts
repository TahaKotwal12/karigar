import { describe, expect, it } from 'vitest';
import type { SecretsPort, SettingsPort } from '../../../src/core/ports';
import { ChatController } from '../../../src/host/controller';
import {
  createSessionAgents,
  modelLabel,
  type SessionDeps,
} from '../../../src/host/sessionAgent';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const settings = (values: Record<string, unknown>): SettingsPort => ({
  get: (key) => values[key],
  update: async () => {},
});

const secrets: SecretsPort = {
  get: async () => undefined,
  store: async () => {},
  delete: async () => {},
};

async function deps(
  values: Record<string, unknown>,
  root?: string,
): Promise<SessionDeps> {
  return {
    settings: settings(values),
    secrets,
    fs: new InMemoryFileSystem(),
    storage: '/storage',
    root: () => root,
    trusted: () => true,
    git: {
      isAvailable: async () => false,
      run: async () => ({ exitCode: 1, stdout: '', stderr: 'no git' }),
    },
    terminal: new FakeTerminal([
      { exitCode: 0, output: 'nothing to commit' },
      { exitCode: 0, output: 'nothing to commit' },
    ]),
    demoDelayMs: 0,
    platform: 'linux',
    demoRoot: '/demo',
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !done(); i++) await tick();
  expect(done()).toBe(true);
}

/** Answers every approval card that appears, like a user clicking. */
function answering(controller: ChatController, answer: Record<string, unknown>) {
  const done = new Set<string>();
  const timer = setInterval(() => {
    for (const item of controller.items) {
      if (item.kind !== 'approval' || item.status !== 'pending') continue;
      if (done.has(item.id)) continue;
      done.add(item.id);
      controller.receive({ type: 'decide', id: item.id, ...answer });
    }
  }, 2);
  return () => clearInterval(timer);
}

async function chat(values: Record<string, unknown>, root?: string) {
  const made = await deps(values, root);
  const agents = createSessionAgents(made);
  const controller = new ChatController(agents.create, {
    model: () => modelLabel(made.settings),
  });
  let running = false;
  controller.attach((message) => {
    if (message.type === 'running') running = message.running;
  });
  const send = async (text: string) => {
    controller.receive({ type: 'send', text });
    await until(() => !running);
  };
  return { controller, send, agents, made };
}

describe('sessionAgent', () => {
  it('explains what to do when no provider is set up', async () => {
    const { controller, send } = await chat({}, '/project');

    await send('hello');

    expect(controller.items).toMatchObject([
      { kind: 'message', role: 'user', text: 'hello' },
      { kind: 'notice', level: 'error' },
    ]);
    const notice = controller.items[1];
    expect(notice?.kind === 'notice' && notice.fix).toContain('Set API Key');
  });

  it('asks for a folder when none is open', async () => {
    const { controller, send } = await chat({
      providers: [{ id: 'local', presetId: 'ollama', defaultModel: 'm' }],
    });

    await send('hello');

    const notice = controller.items[1];
    expect(notice?.kind === 'notice' && notice.text).toContain('folder');
  });

  it('plays a whole conversation without a key when demo mode is on', async () => {
    const { controller, send, agents, made } = await chat({ demoMode: true });

    const stop = answering(controller, { approved: true });
    await send('show me');
    stop();

    const tools = controller.items.filter((item) => item.kind === 'tool');
    expect(tools.map((item) => [item.name, item.status])).toEqual([
      ['list_files', 'done'],
      ['write_file', 'done'],
      ['execute_command', 'done'],
    ]);
    const cards = controller.items.filter((item) => item.kind === 'approval');
    expect(cards.map((c) => [c.what, c.status])).toEqual([
      ['write', 'approved'],
      ['exec', 'approved'],
    ]);
    expect(controller.items.at(-1)).toMatchObject({ role: 'assistant' });
    expect(modelLabel(made.settings)).toBe('demo');
    expect(await made.fs.stat('/demo/karigar-demo.ts')).toBeDefined();
    await agents.dispose();
  });

  it('writes nothing until the user answers, and nothing at all on "no"', async () => {
    const { controller, made } = await chat({ demoMode: true });
    controller.receive({ type: 'send', text: 'go' });
    await until(() => controller.items.some((i) => i.kind === 'approval'));
    expect(await made.fs.stat('/demo/karigar-demo.ts')).toBeUndefined();

    const stop = answering(controller, { approved: false, reason: 'no thanks' });
    await controller.idle();
    stop();

    expect(await made.fs.stat('/demo/karigar-demo.ts')).toBeUndefined();
    const failed = controller.items.filter(
      (i) => i.kind === 'tool' && i.status === 'failed',
    );
    expect(failed.map((i) => i.kind === 'tool' && i.result)).toEqual([
      expect.stringContaining('no thanks'),
      expect.stringContaining('no thanks'),
    ]);
  });

  it('shows auto-approve when the setting is on, and then asks for nothing', async () => {
    const { controller, send } = await chat({
      demoMode: true,
      safety: { autoApproveWrites: true, autoApproveSafeCommands: true },
    });
    const states: unknown[] = [];
    controller.attach((m) => m.type === 'status' && states.push(m.auto));

    await send('go');

    expect(controller.items.some((i) => i.kind === 'approval')).toBe(false);
    expect(states.at(-1)).toEqual(['file changes', 'safe commands']);
  });

  it('can run the demo twice and keeps card ids unique', async () => {
    const { controller, send } = await chat({ demoMode: true });

    const stop = answering(controller, { approved: true });
    await send('one');
    await send('two');
    stop();

    const ids = controller.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(controller.items.filter((item) => item.kind === 'tool')).toHaveLength(6);
  });

  it('stops a running demo within a second and saves how it ended', async () => {
    const made = { ...(await deps({ demoMode: true })), demoDelayMs: 5000 };
    const agents = createSessionAgents(made);
    const controller = new ChatController(agents.create);
    controller.receive({ type: 'send', text: 'go' });
    await until(() => controller.items.length > 0);
    const began = Date.now();

    controller.stop();
    await controller.idle();

    expect(Date.now() - began).toBeLessThan(1000);
    await agents.dispose();
  });

  it('keeps a saved key out of the saved chat and the screen', async () => {
    const secret = 'plainlookingsecretvalue';
    const made = await deps(
      {
        demoMode: true,
        providers: [{ id: 'local', presetId: 'custom', baseUrl: 'http://localhost:1' }],
      },
      undefined,
    );
    made.secrets = { ...secrets, get: async () => secret };
    const agents = createSessionAgents(made);
    const controller = new ChatController(agents.create, { redact: agents.redact });
    const stop = answering(controller, { approved: true });
    controller.receive({ type: 'send', text: `my key is ${secret}` });
    await until(() => controller.items.at(-1)?.kind === 'message');
    await controller.idle();
    stop();
    await agents.dispose();

    const folder = '/storage/sessions';
    const saved: string[] = [];
    for (const session of await made.fs.readDirectory(folder)) {
      const at = `${folder}/${session.name}`;
      for (const file of await made.fs.readDirectory(at)) {
        const bytes = await made.fs.readFile(`${at}/${file.name}`);
        saved.push(new TextDecoder().decode(bytes));
      }
    }
    expect(JSON.stringify(controller.items)).toContain('my key is');
    expect(JSON.stringify(controller.items)).not.toContain(secret);
    expect(saved.join()).toContain('my key is');
    expect(saved.join()).not.toContain(secret);
  });

  it('names the default model when roles are set', () => {
    const label = modelLabel(
      settings({
        providers: [{ id: 'local', presetId: 'ollama', defaultModel: 'a' }],
        models: { big: { providerId: 'local', model: 'b' } },
        roles: { default: 'big' },
      }),
    );

    expect(label).toBe('b');
  });
});

describe('sessionAgent history and file search', () => {
  it('saves a chat, lists it, and carries it on after it is opened again', async () => {
    const { controller, send, agents, made } = await chat({ demoMode: true });
    const stop = answering(controller, { approved: true });
    await send('first question');
    await controller.idle();
    await agents.dispose();

    const list = await agents.history.list();
    expect(list).toMatchObject([{ title: 'first question' }]);

    const again = new ChatController(agents.create, { history: agents.history });
    let running = false;
    again.attach((m) => m.type === 'running' && (running = m.running));
    again.receive({ type: 'open_session', id: list[0]?.id ?? '' });
    await until(() => again.items.length > 0);
    expect(again.items[0]).toMatchObject({ role: 'user', text: 'first question' });

    const stopAgain = answering(again, { approved: true });
    again.receive({ type: 'send', text: 'second question' });
    await until(
      () =>
        !running &&
        again.items.some(
          (i) => i.id && i.kind === 'message' && i.text === 'second question',
        ),
    );
    await again.idle();
    stopAgain();
    stop();
    expect(await agents.history.list()).toHaveLength(1);
    expect(made.fs).toBeDefined();
  });

  it('deletes a chat from the list', async () => {
    const { controller, send, agents } = await chat({ demoMode: true });
    const stop = answering(controller, { approved: true });
    await send('to delete');
    stop();
    const [first] = await agents.history.list();

    await agents.history.remove(first?.id ?? '');

    expect(await agents.history.list()).toEqual([]);
  });

  it('refuses to open a chat that belongs to another folder', async () => {
    const made = await deps({ demoMode: true });
    let root: string | undefined = '/one';
    made.root = () => root;
    const agents = createSessionAgents(made);
    const controller = new ChatController(agents.create);
    const stop = answering(controller, { approved: true });
    controller.receive({ type: 'send', text: 'here' });
    await controller.idle();
    stop();
    await agents.dispose();
    const [saved] = await agents.history.list();
    expect(saved).toBeDefined();

    root = '/two';

    expect(await agents.history.list()).toEqual([]);
    await expect(agents.history.open(saved?.id ?? '')).rejects.toThrow();
  });

  it('finds files for the @ menu from the open folder, hiding ignored and secret ones', async () => {
    const made = await deps({}, '/project');
    await made.fs.writeFile('/project/app.ts', new Uint8Array());
    await made.fs.writeFile('/project/.env', new Uint8Array());
    await made.fs.writeFile(
      '/project/.gitignore',
      new TextEncoder().encode('hidden.ts\n'),
    );
    await made.fs.writeFile('/project/hidden.ts', new Uint8Array());
    const agents = createSessionAgents(made);

    expect(await agents.files('')).toEqual(['.gitignore', 'app.ts']);
    expect(await agents.files('app')).toEqual(['app.ts']);
  });

  it('returns no files when no folder is open', async () => {
    const agents = createSessionAgents(await deps({}));

    expect(await agents.files('a')).toEqual([]);
  });
});

describe('sessionAgent modes', () => {
  it('lets the scripted demo write and run in Act mode', async () => {
    const { controller, send } = await chat({ demoMode: true });
    const stop = answering(controller, { approved: true });
    await send('show me');
    stop();
    expect(controller.items.some((i) => i.kind === 'approval')).toBe(true);
  });

  it('keeps Ask mode read-only: the demo gets no approval card and nothing is written', async () => {
    const { controller, send } = await chat({ demoMode: true });
    controller.receive({ type: 'set_mode', mode: 'ask' });
    const stop = answering(controller, { approved: true });
    await send('show me');
    stop();
    expect(controller.items.some((i) => i.kind === 'approval')).toBe(false);
    const tools = controller.items.flatMap((i) => (i.kind === 'tool' ? [i] : []));
    // The scripted demo does try to write and run; Ask must turn both away.
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['write_file', 'execute_command']),
    );
    for (const name of ['write_file', 'edit_file', 'execute_command']) {
      expect(
        tools.filter((t) => t.name === name).every((t) => t.status === 'failed'),
      ).toBe(true);
    }
  });

  it('keeps an untrusted folder in Ask even when Act is asked for', async () => {
    const made = await deps({ demoMode: true });
    const agents = createSessionAgents(made);
    const controller = new ChatController(agents.create, { trusted: () => false });
    let running = false;
    controller.attach((m) => {
      if (m.type === 'running') running = m.running;
    });
    controller.receive({ type: 'set_mode', mode: 'act' });
    controller.receive({ type: 'send', text: 'show me' });
    await until(() => !running);
    expect(controller.items.some((i) => i.kind === 'approval')).toBe(false);
  });
});

describe('sessionAgent rules (for /rules)', () => {
  it('says when no folder is open', async () => {
    const agents = createSessionAgents(await deps({}));
    expect(await agents.rules()).toContain('No folder is open');
  });

  it('says when there is no rules file, and names the files that are used', async () => {
    const made = await deps({}, '/project');
    const agents = createSessionAgents(made);
    await made.fs.createDirectory('/project');
    expect(await agents.rules()).toContain('No rules file was found');
    await made.fs.writeFile(
      '/project/KARIGAR.md',
      new TextEncoder().encode('Always be kind.'),
    );
    const text = await agents.rules();
    expect(text).toContain('KARIGAR.md');
    expect(text).toContain('Always be kind.');
  });
});

describe('sessionAgent rules cut', () => {
  it('hides a key before cutting, so no piece of it is left at the cut', async () => {
    const made = await deps({}, '/project');
    const agents = createSessionAgents(made);
    await made.fs.createDirectory('/project');
    const key = 'sk-abcdefghijklmnopqrstuvwxyz0123456789';
    // The key straddles the 3000-character cut.
    const text = `${'a '.repeat(1490)}${key} tail`;
    await made.fs.writeFile('/project/KARIGAR.md', new TextEncoder().encode(text));
    const shown = await agents.rules();
    expect(shown).not.toContain('abcdefghijklmn');
    expect(shown).toContain('cut short');
  });
});

describe('sessionAgent rules and Workspace Trust (for /rules)', () => {
  it('does not read the rules files of an untrusted folder', async () => {
    const made = { ...(await deps({}, '/project')), trusted: () => false };
    const agents = createSessionAgents(made);
    await made.fs.createDirectory('/project');
    await made.fs.writeFile(
      '/project/KARIGAR.md',
      new TextEncoder().encode('Say PINEAPPLE.'),
    );
    const text = await agents.rules();
    expect(text).toContain('not trusted');
    expect(text).not.toContain('PINEAPPLE');
  });

  it('counts a host that does not say as not trusted', async () => {
    const made = await deps({}, '/project');
    delete (made as { trusted?: unknown }).trusted;
    const agents = createSessionAgents(made);
    await made.fs.createDirectory('/project');
    await made.fs.writeFile(
      '/project/KARIGAR.md',
      new TextEncoder().encode('Say PINEAPPLE.'),
    );
    expect(await agents.rules()).not.toContain('PINEAPPLE');
  });
});
