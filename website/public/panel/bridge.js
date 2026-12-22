// Plays the part of VS Code for the demo. Every answer is written here: no AI, no network.
(() => {
  const status = {
    trusted: true,
    model: 'demo (no AI is running)',
    mode: 'act',
    context: { used: 12480, limit: 128000 },
  };
  const post = (message) => window.postMessage(message, '*');
  const tell = (what) =>
    window.parent.postMessage({ karigarDemo: what }, window.location.origin);
  const say = (id, role, text) => ({ kind: 'message', id, role, text });
  const tool = (id, name, target, result) => ({
    kind: 'tool',
    id,
    name,
    target,
    status: result ? 'done' : 'running',
    ...(result ? { result } : {}),
  });
  const card = (state) => ({
    kind: 'approval',
    id: 'change',
    what: 'write',
    risk: 'write',
    title: 'Change src/trade.ts',
    path: 'src/trade.ts',
    diff: '-  return amount * rate;\n+  return amount * rate + 2;',
    added: 1,
    removed: 1,
    sensitive: false,
    status: state,
    impact: {
      items: [
        {
          name: 'settleTrade',
          kind: 'function',
          at: 'src/trade.ts:8',
          answered: true,
          total: 2,
          files: 2,
          places: ['src/report.ts:21', 'src/api/orders.ts:57'],
        },
      ],
    },
  });

  let timers = [];
  let mode = 'act';
  let count = 0;
  const later = (ms, job) => timers.push(setTimeout(job, ms));
  const item = (value) => post({ type: 'item', item: value });
  const blank = (extra = {}) =>
    post({ type: 'state', items: [], running: false, ...status, mode, ...extra });

  function play() {
    timers.forEach(clearTimeout);
    timers = [];
    mode = 'act';
    tell('reset');
    post({
      type: 'state',
      items: [say('ask', 'user', 'Make settleTrade add 2 to the fee.')],
      running: true,
      ...status,
      mode,
    });
    later(500, () => item(tool('find', 'find_symbol', 'settleTrade')));
    later(1100, () =>
      item(tool('find', 'find_symbol', 'settleTrade', '1 definition, 2 uses')),
    );
    later(1300, () => item(tool('read', 'read_file', 'src/trade.ts')));
    later(1800, () => item(tool('read', 'read_file', 'src/trade.ts', '10 lines')));
    later(2200, () => {
      item(card('pending'));
      post({ type: 'status', ...status, mode, waiting: true });
    });
  }

  function decide(approved) {
    item(card(approved ? 'approved' : 'rejected'));
    post({ type: 'status', ...status, mode, waiting: false, canUndo: approved });
    tell(approved ? 'approved' : 'rejected');
    later(700, () => {
      item(
        say(
          'end',
          'assistant',
          approved
            ? 'Changed. `src/report.ts` and `src/api/orders.ts` use this function, so check both before you ship. You can undo this with one click.'
            : 'Fine, I left the file alone. Nothing was changed.',
        ),
      );
      post({ type: 'running', running: false });
    });
  }

  function answer(text) {
    count += 1;
    item(say(`you${count}`, 'user', text));
    later(500, () =>
      item(
        say(
          `demo${count}`,
          'assistant',
          'This page is a script, so I cannot really answer that. The real one lives in VS Code, and it can.',
        ),
      ),
    );
  }

  const replies = {
    ready: () => blank(),
    send: (message) => answer(String(message.text ?? '')),
    decide: (message) => decide(message.approved === true),
    stop: () => {
      timers.forEach(clearTimeout);
      post({ type: 'running', running: false });
    },
    undo: () => {
      tell('reset');
      post({ type: 'status', ...status, mode, canUndo: false });
      item(say('undone', 'assistant', 'Undone. The file is back to how it was.'));
    },
    new_chat: () => {
      timers.forEach(clearTimeout);
      tell('reset');
      blank();
    },
    history: () =>
      post({ type: 'sessions', sessions: [], note: 'The demo keeps no history.' }),
    set_mode: (message) => {
      mode = message.mode;
      post({ type: 'status', ...status, mode });
    },
    search_files: (message) =>
      post({
        type: 'files',
        n: message.n,
        files: ['src/trade.ts', 'src/report.ts', 'src/api/orders.ts'],
      }),
    suggest_mode: (message) => post({ type: 'mode_hint', n: message.n }),
  };
  window.acquireVsCodeApi = () => ({
    getState() {},
    setState() {},
    postMessage: (message) => setTimeout(() => replies[message.type]?.(message), 20),
  });
  window.addEventListener('message', (event) => {
    if (event.source === window.parent && event.data?.karigarDemo === 'play') play();
  });
})();
