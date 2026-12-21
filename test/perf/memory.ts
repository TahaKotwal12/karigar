/**
 * Memory over long chats, run by `npm run perf`. The real chat path (controller,
 * agent, saving to disk) talks to a pretend model on this computer. Prints one
 * line of JSON. Needs `node --expose-gc`.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { secretKeyFor } from '../../src/core/config';
import { ChatController } from '../../src/host/controller';
import { NodeGit } from '../../src/host/git';
import { createSessionAgents } from '../../src/host/sessionAgent';
import { startMockServer } from '../contract/mockServer';
import { FakeTerminal } from '../fakes/fakeTerminal';
import { InMemorySecrets } from '../fakes/inMemorySecrets';
import { nodeFileSystem } from '../fakes/nodeFileSystem';

const MESSAGES = 200;

const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
/** About 2 KB of words, then "I am done". */
const REPLY = [
  data({ choices: [{ delta: { content: 'Here is what I found. '.repeat(90) } }] }),
  data({
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              function: {
                name: 'attempt_completion',
                arguments: JSON.stringify({ summary: 'Done.' }),
              },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
  }),
  'data: [DONE]\n\n',
];

function heap(): number {
  const collect = globalThis.gc;
  if (!collect) throw new Error('Run with node --expose-gc.');
  collect();
  collect();
  return process.memoryUsage().heapUsed;
}

async function main() {
  const folder = await mkdtemp(join(tmpdir(), 'karigar-perf-'));
  const server = await startMockServer();
  server.reply({ chunks: REPLY });
  const profile = { id: 'local', baseUrl: `${server.url}/v1` };
  const settings: Record<string, unknown> = {
    providers: [{ ...profile, presetId: 'openai', defaultModel: 'perf-model' }],
  };
  const secrets = new InMemorySecrets();
  await secrets.store(secretKeyFor(profile), 'perf-key');
  const agents = createSessionAgents({
    settings: { get: (key) => settings[key], update: async () => {} },
    secrets,
    fs: nodeFileSystem,
    git: new NodeGit(),
    terminal: new FakeTerminal([]),
    storage: join(folder, 'storage'),
    root: () => join(folder, 'project'),
    demoRoot: join(folder, 'demo'),
  });
  await nodeFileSystem.createDirectory(join(folder, 'project'));
  /** Everything a chat is made of: all of it must go when the chat is closed. */
  let parts: { what: string; ref: WeakRef<object> }[] = [];
  const watch = (what: string, thing: object | undefined) => {
    if (thing) parts.push({ what, ref: new WeakRef(thing) });
  };
  const chat = new ChatController(
    (onEvent) => {
      const agent = agents.create(onEvent);
      watch('agent', agent);
      return agent;
    },
    { redact: agents.redact, trusted: () => true },
  );
  let finished = () => {};
  let problem = '';
  chat.attach((message) => {
    if (message.type === 'item' && message.item.kind === 'notice') {
      if (message.item.level === 'error') problem = message.item.text;
    }
    if (message.type === 'running' && !message.running) finished();
  });

  const talk = async (count: number) => {
    for (let i = 0; i < count; i++) {
      const done = new Promise<void>((resolve) => (finished = resolve));
      chat.receive({ type: 'send', text: `Message ${i}: please look again.` });
      await done;
      if (problem) throw new Error(problem);
      if (!server.requests.length) throw new Error(`message ${i} never reached a model`);
      // The pretend server keeps what it was sent; that is not Karigar's memory.
      server.requests.length = 0;
    }
  };
  const close = async () => {
    watch('first row', chat.items[0]);
    watch('last row', chat.items.at(-1));
    chat.newChat();
    await chat.idle();
  };
  /** What closed chats left alive. The newest agent belongs to the open chat. */
  const survivors = async () => {
    // Weak references hold on until the current turn of the program is over.
    await new Promise((resolve) => setTimeout(resolve, 100));
    heap();
    const closed = parts.slice(0, -1);
    parts = parts.slice(-1);
    return closed.filter((part) => part.ref.deref()).map((part) => part.what);
  };
  const rowsShown = () => {
    // Each message leaves what was typed, the reply and the "done" summary.
    if (chat.items.length !== 3 * MESSAGES) {
      throw new Error(`expected ${3 * MESSAGES} rows, saw ${chat.items.length}`);
    }
    return chat.items.length;
  };

  try {
    // The first messages load code and caches that are meant to stay.
    await talk(10);
    await close();
    await survivors();
    const start = heap();
    await talk(MESSAGES);
    const open = heap();
    const shown = rowsShown();
    await close();
    const kept = await survivors();
    const afterFirst = heap();
    await talk(MESSAGES);
    rowsShown();
    await close();
    kept.push(...(await survivors()));
    const afterSecond = heap();
    console.log(
      JSON.stringify({
        messages: MESSAGES,
        shown,
        kept,
        openPerMessage: (open - start) / MESSAGES,
        leftAfterFirst: afterFirst - start,
        leftAfterSecond: afterSecond - afterFirst,
      }),
    );
  } finally {
    await agents.dispose();
    await server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
