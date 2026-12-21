// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../../webview/src/bridge';
import { SettingsApp } from '../../webview/src/settings/SettingsApp';
import type { SettingsToHost } from '../../webview/src/settingsProtocol';

afterEach(cleanup);

const KEY = 'sk-test-SECRET-9876543210';

const presets = [
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    adapter: 'openai-compatible',
    needsKey: true,
    notes: 'Hosted open models.',
    docsUrl: '',
    keyUrl: 'https://console.groq.com/keys',
    defaultModels: ['m1'],
    supportsModelList: true,
  },
  {
    id: 'ollama',
    label: 'Ollama (on this computer)',
    baseUrl: 'http://localhost:11434/v1',
    adapter: 'openai-compatible',
    needsKey: false,
    freeTier: 'Free: the model runs on your own computer.',
    notes: 'Start Ollama first.',
    docsUrl: '',
    defaultModels: ['qwen3:8b'],
    supportsModelList: true,
  },
];

const saved = {
  id: 'groq',
  presetId: 'groq',
  label: 'Groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  adapter: 'openai-compatible',
  defaultModel: 'm1',
  needsKey: true,
  hasKey: true,
  insecure: false,
};

function start() {
  const posted: SettingsToHost[] = [];
  let listener: (data: unknown) => void = () => {};
  const bridge: Bridge<SettingsToHost> = {
    post: (m) => posted.push(m),
    subscribe: (next) => {
      listener = next;
      return () => {};
    },
    getState: () => undefined,
    setState: () => {},
  };
  const view = render(<SettingsApp bridge={bridge} />);
  const receive = (message: Record<string, unknown>) => act(() => listener(message));
  const general = (extra: Record<string, unknown> = {}) =>
    receive({
      type: 'settings_general',
      roles: {},
      choices: [],
      safety: {
        autoApproveReads: true,
        autoApproveWrites: false,
        autoApproveSafeCommands: false,
        commandTimeoutSec: 120,
        testPathGlobs: ['**/test/**', '**/*.spec.*'],
      },
      budget: {
        maxTokensPerRun: 0,
        maxCostUsdPerRun: 0,
        maxIterations: 25,
        maxRetriesPerTask: 3,
      },
      ...extra,
    });
  const state = (providers: unknown[] = [], extra: Record<string, unknown> = {}) => {
    receive({
      type: 'settings_state',
      presets,
      providers,
      models: [],
      problems: [],
      ...extra,
    });
    general();
  };
  const last = <T extends SettingsToHost['type']>(type: T) =>
    posted
      .filter((m): m is Extract<SettingsToHost, { type: T }> => m.type === type)
      .at(-1);
  return { ...view, posted, receive, state, general, last };
}

describe('settings: first load', () => {
  it('asks for the settings and shows a loading state until they come', () => {
    const app = start();

    expect(app.posted[0]).toEqual({ type: 'settings_load' });
    expect(screen.getByRole('status').textContent).toMatch(/Loading/);
  });

  it('shows an empty state and lists free options first with their hint', () => {
    const app = start();

    app.state();

    expect(screen.getByText(/No provider yet/)).toBeTruthy();
    const buttons = screen
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(buttons.indexOf('Add Ollama (on this computer)')).toBeLessThan(
      buttons.indexOf('Add Groq'),
    );
    expect(screen.getByText('Free option')).toBeTruthy();
    expect(screen.getByText(/the model runs on your own computer/)).toBeTruthy();
  });

  it('shows ignored settings in an alert', () => {
    const app = start();

    app.state([], { problems: ['karigar.providers entry 2 is not valid.'] });

    expect(screen.getByRole('alert').textContent).toMatch(/entry 2/);
  });

  it('ignores a message that does not fit', () => {
    const app = start();

    app.receive({ type: 'settings_state', providers: 'nope' });

    expect(screen.getByRole('status').textContent).toMatch(/Loading/);
  });
});

describe('settings: add form validation', () => {
  const open = (label = 'Add Groq') => {
    const app = start();
    app.state();
    fireEvent.click(screen.getByRole('button', { name: label }));
    return app;
  };
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('starts from the preset and shows no error until you try to save', () => {
    open();

    expect((screen.getByLabelText('Server address') as HTMLInputElement).value).toBe(
      'https://api.groq.com/openai/v1',
    );
    expect((screen.getByLabelText('Model name') as HTMLInputElement).value).toBe('m1');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['not an address', 'nonsense', /does not look like an address/],
    ['a password in it', 'https://u:p@x.com/v1', /No password/],
    ['the wrong scheme', 'ftp://x.com', /http/],
    ['an empty box', '', /Type the server address/],
    ['an unfilled name', 'https://YOUR-RESOURCE.x.com/v1', /YOUR-/],
  ])('refuses %s and sends nothing', (_name, value, message) => {
    const app = open();

    type('Server address', value);
    submit();

    expect(screen.getByRole('alert').textContent).toMatch(message);
    expect(app.last('settings_save_provider')).toBeUndefined();
  });

  it('refuses a key with a space, naming the problem but not repeating the key', () => {
    const app = open();

    type('API key', 'abc def');
    submit();

    expect(screen.getByRole('alert').textContent).toMatch(/no spaces/);
    expect(app.last('settings_save_provider')).toBeUndefined();
  });

  it('sends the typed key once, with the form, and clears the box when saved', () => {
    const app = open();

    type('API key', ` ${KEY} `);
    submit();

    const sent = app.last('settings_save_provider');
    expect(sent?.input).toMatchObject({ presetId: 'groq', key: KEY });
    app.receive({ type: 'settings_done', n: sent?.n, ok: true });
    app.state([{ ...saved }]);
    expect(app.container.innerHTML).not.toContain(KEY);
    expect(screen.queryByLabelText('Server address')).toBeNull();
  });

  it('keeps the form and shows the reason when the save is refused', () => {
    const app = open();
    submit();
    const sent = app.last('settings_save_provider');

    app.receive({
      type: 'settings_done',
      n: sent?.n,
      ok: false,
      message: 'Not saved: nope.',
    });

    expect(screen.getByRole('alert').textContent).toBe('Not saved: nope.');
    expect(screen.getByLabelText('Server address')).toBeTruthy();
  });

  it('shows Saving while it waits and cannot be double-submitted', () => {
    const app = open();

    submit();

    const button = screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(app.posted.filter((m) => m.type === 'settings_save_provider')).toHaveLength(1);
  });

  it('says a local provider needs no key and shows no key box', () => {
    open('Add Ollama (on this computer)');

    expect(screen.getByText(/needs no key/)).toBeTruthy();
    expect(screen.queryByLabelText('API key')).toBeNull();
  });
});

describe('settings: saved providers', () => {
  const withSaved = () => {
    const app = start();
    app.state([saved]);
    return app;
  };

  it('shows only that a key is saved, never a key, and an empty key box with a placeholder', () => {
    const app = withSaved();
    expect(screen.getByText(/key saved/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit groq' }));

    const box = screen.getByLabelText('API key') as HTMLInputElement;
    expect(box.value).toBe('');
    expect(box.type).toBe('password');
    expect(box.placeholder).toMatch(/saved/);
    expect(app.container.innerHTML).not.toContain(KEY);
  });

  it('sends removeKey, and no key, when asked to remove it', () => {
    const app = withSaved();
    fireEvent.click(screen.getByRole('button', { name: 'Edit groq' }));

    fireEvent.click(screen.getByLabelText('Remove the saved key'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const input = app.last('settings_save_provider')?.input;
    expect(input).toMatchObject({ id: 'groq', removeKey: true });
    expect(input?.key).toBeUndefined();
  });

  it('tests a connection: testing state, then a plain message with the time', () => {
    const app = withSaved();

    fireEvent.click(screen.getByRole('button', { name: 'Test groq' }));
    const busy = screen.getByRole('button', { name: 'Test groq' }) as HTMLButtonElement;
    expect(busy.textContent).toBe('Testing…');
    expect(busy.disabled).toBe(true);
    const asked = app.last('settings_test');
    app.receive({
      type: 'settings_test_result',
      n: asked?.n,
      id: 'groq',
      ok: true,
      message: 'groq works. It answered in 120 ms.',
      latencyMs: 120,
    });

    expect(screen.getByRole('status').textContent).toMatch(/120 ms/);
  });

  it('shows a failed test as an alert and ignores an answer to an older test', () => {
    const app = withSaved();
    fireEvent.click(screen.getByRole('button', { name: 'Test groq' }));
    const first = app.last('settings_test');
    fireEvent.click(screen.getByRole('button', { name: 'Test groq' }));
    expect(app.posted.filter((m) => m.type === 'settings_test')).toHaveLength(1);

    app.receive({
      type: 'settings_test_result',
      n: (first?.n ?? 0) + 99,
      id: 'groq',
      ok: true,
      message: 'old answer',
    });
    expect(screen.queryByText('old answer')).toBeNull();
    app.receive({
      type: 'settings_test_result',
      n: first?.n,
      id: 'groq',
      ok: false,
      message: 'groq did not work. The key was refused.',
    });

    expect(screen.getByRole('alert').textContent).toMatch(/refused/);
  });

  it('offers Test anyway when the address is not encrypted, and resends with consent', () => {
    const app = start();
    app.state([{ ...saved, insecure: true }]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit groq' }));
    fireEvent.click(
      screen.getAllByRole('button', { name: /Test connection/ })[0] as HTMLElement,
    );
    const asked = app.last('settings_test');
    app.receive({
      type: 'settings_test_result',
      n: asked?.n,
      id: 'groq',
      ok: false,
      needsConsent: true,
      message: 'This address is not encrypted (http).',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Test anyway' }));

    expect(app.last('settings_test')).toMatchObject({ allowInsecure: true });
  });

  it('asks before removing, and only then sends', () => {
    const app = withSaved();

    fireEvent.click(screen.getByRole('button', { name: 'Remove groq' }));
    expect(app.last('settings_remove_provider')).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(app.last('settings_remove_provider')).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Remove groq' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));

    expect(app.last('settings_remove_provider')).toMatchObject({ id: 'groq' });
  });
});

describe('settings: model picker and abilities', () => {
  const edit = () => {
    const app = start();
    app.state([saved]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit groq' }));
    return app;
  };

  it('fetches the list into the model box and lets you type your own name', () => {
    const app = edit();

    fireEvent.click(screen.getByRole('button', { name: 'Get model list' }));
    expect(screen.getByRole('button', { name: 'Reading the list…' })).toBeTruthy();
    const asked = app.last('settings_models');
    app.receive({
      type: 'settings_models_result',
      n: asked?.n,
      id: 'groq',
      ok: true,
      models: ['alpha', 'beta'],
    });

    expect(screen.getByRole('status').textContent).toMatch(/2 models found/);
    const options = app.container.querySelectorAll('datalist option');
    expect([...options].map((o) => o.getAttribute('value'))).toEqual(
      expect.arrayContaining(['alpha', 'beta']),
    );
    fireEvent.change(screen.getByLabelText('Model name'), {
      target: { value: 'my-own' },
    });
    expect((screen.getByLabelText('Model name') as HTMLInputElement).value).toBe(
      'my-own',
    );
  });

  it('shows why the list failed, and keeps manual entry working', () => {
    const app = edit();
    fireEvent.click(screen.getByRole('button', { name: 'Get model list' }));

    app.receive({
      type: 'settings_models_result',
      n: app.last('settings_models')?.n,
      id: 'groq',
      ok: false,
      models: [],
      message: 'The provider listed no models. Type the name.',
    });

    expect(screen.getByRole('alert').textContent).toMatch(/Type the name/);
    expect(screen.getByLabelText('Model name')).toBeTruthy();
  });

  it('saves the context window and tools mode, and refuses a bad number', () => {
    const app = edit();

    fireEvent.change(screen.getByLabelText('Context window (tokens)'), {
      target: { value: '12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save model settings' }));
    expect(screen.getByRole('alert').textContent).toMatch(/from 1000 up/);
    expect(app.last('settings_save_model')).toBeUndefined();

    fireEvent.change(screen.getByLabelText('Context window (tokens)'), {
      target: { value: '64000' },
    });
    fireEvent.change(screen.getByLabelText('How it uses tools'), {
      target: { value: 'xml' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save model settings' }));

    expect(app.last('settings_save_model')).toMatchObject({
      providerId: 'groq',
      model: 'm1',
      toolStrategy: 'xml',
      contextWindow: 64000,
    });
  });

  it('starts from the saved override', () => {
    const app = start();
    app.state([saved], {
      models: [
        { providerId: 'groq', model: 'm1', toolStrategy: 'native', contextWindow: 8000 },
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit groq' }));

    expect(
      (screen.getByLabelText('Context window (tokens)') as HTMLInputElement).value,
    ).toBe('8000');
    expect((screen.getByLabelText('How it uses tools') as HTMLSelectElement).value).toBe(
      'native',
    );
  });

  it('saves abilities for the saved model, not for a different name typed in the box', () => {
    const app = edit();

    fireEvent.change(screen.getByLabelText('Model name'), { target: { value: 'other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save model settings' }));

    expect(app.last('settings_save_model')).toMatchObject({ model: 'm1' });
    expect(screen.getByText(/Abilities of m1/)).toBeTruthy();
  });

  it('says Saved after the abilities are stored', () => {
    const app = edit();
    fireEvent.click(screen.getByRole('button', { name: 'Save model settings' }));

    app.receive({
      type: 'settings_done',
      n: app.last('settings_save_model')?.n,
      ok: true,
    });

    expect(screen.getByRole('status').textContent).toBe('Saved.');
  });

  it('does not show an old failure when a form is opened later', () => {
    const app = start();
    app.state([saved]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove groq' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    app.receive({
      type: 'settings_done',
      n: 1,
      ok: false,
      message: 'That provider no longer exists.',
    });
    expect(screen.getByRole('alert').textContent).toMatch(/no longer exists/);

    fireEvent.click(screen.getByRole('button', { name: 'Edit groq' }));

    expect(screen.queryByText(/no longer exists/)).toBeNull();
  });

  it('forgets an old test result once the provider is saved again', () => {
    const app = edit();
    fireEvent.click(
      screen.getAllByRole('button', { name: /Test connection/ })[0] as HTMLElement,
    );
    app.receive({
      type: 'settings_test_result',
      n: app.last('settings_test')?.n,
      id: 'groq',
      ok: true,
      message: 'groq works. It answered in 5 ms.',
    });
    expect(screen.getAllByText(/answered in 5 ms/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.queryByText(/answered in 5 ms/)).toBeNull();
  });

  it('asks for a model name before saving a provider', () => {
    const app = edit();

    fireEvent.change(screen.getByLabelText('Model name'), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert').textContent).toMatch(/Type the model name/);
    expect(app.last('settings_save_provider')).toBeUndefined();
  });

  it('never puts the typed key in a message other than its one save', () => {
    const app = edit();

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(
      screen.getAllByRole('button', { name: /Test connection/ })[0] as HTMLElement,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Get model list' }));

    const others = app.posted.filter((m) => m.type !== 'settings_save_provider');
    expect(JSON.stringify(others)).not.toContain(KEY);
  });
});

const ROLES = [
  'default',
  'planner',
  'architect',
  'tester',
  'developer',
  'reviewer',
  'summarizer',
];

describe('settings: roles', () => {
  const choices = [
    { value: 'groq:m1', label: 'm1 (groq)' },
    { value: 'ollama:qwen3:8b', label: 'qwen3:8b (ollama)' },
  ];

  it('asks for a provider first when there is no model to choose', () => {
    const app = start();
    app.state();

    expect(screen.getByText(/Add a provider first/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows one row for each role with its current model', () => {
    const app = start();
    app.state([saved]);
    app.general({ choices, roles: { planner: 'groq:m1' } });

    expect(
      screen.getByRole('table', { name: /Which model each role uses/ }),
    ).toBeTruthy();
    for (const role of ROLES) {
      expect(
        screen.getByRole('combobox', {
          name: new RegExp(
            '^Model for ' + (role === 'default' ? 'Everything' : role),
            'i',
          ),
        }),
      ).toBeTruthy();
    }
    expect(
      (screen.getByRole('combobox', { name: 'Model for Planner' }) as HTMLSelectElement)
        .value,
    ).toBe('groq:m1');
  });

  it('saves a role when the choice changes, keeping colons in model names', () => {
    const app = start();
    app.state([saved]);
    app.general({ choices });

    fireEvent.change(screen.getByRole('combobox', { name: 'Model for Developer' }), {
      target: { value: 'ollama:qwen3:8b' },
    });

    const sent = app.last('settings_save_role');
    expect(sent).toMatchObject({ role: 'developer', choice: 'ollama:qwen3:8b' });
    app.receive({ type: 'settings_done', n: sent?.n, ok: true });
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('Saved.');
  });

  it('shows why a role could not be saved', () => {
    const app = start();
    app.state([saved]);
    app.general({ choices });
    fireEvent.change(screen.getByRole('combobox', { name: 'Model for Tester' }), {
      target: { value: 'groq:m1' },
    });

    app.receive({
      type: 'settings_done',
      n: app.last('settings_save_role')?.n,
      ok: false,
      message: 'Pick one of the listed models.',
    });

    expect(screen.getByRole('alert').textContent).toBe('Pick one of the listed models.');
  });
});

describe('settings: safety', () => {
  const form = () => screen.getByRole('form', { name: 'Safety settings' });
  const base = () => {
    const app = start();
    app.state();
    return app;
  };

  it('shows the saved switches, patterns and what is always protected', () => {
    base();

    // Ordinary reads never ask, so there is no switch that pretends otherwise.
    expect(screen.queryByLabelText(/Read files without asking/)).toBeNull();
    expect(
      (screen.getByLabelText('Save file changes without asking') as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(
      (screen.getByLabelText(/Test file patterns/) as HTMLTextAreaElement).value,
    ).toBe('**/test/**\n**/*.spec.*');
    expect(form().textContent).toMatch(/What is always protected/);
  });

  it('needs a second click before skipping the approval for writes', () => {
    const app = base();

    fireEvent.click(screen.getByLabelText('Save file changes without asking'));
    expect(
      (screen.getByLabelText('Save file changes without asking') as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(screen.getByRole('alert').textContent).toMatch(/without asking you each time/);
    fireEvent.click(screen.getByRole('button', { name: 'Save safety settings' }));
    expect(app.last('settings_save_safety')?.safety.autoApproveWrites).toBe(false);

    fireEvent.click(screen.getByLabelText('Save file changes without asking'));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, allow it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save safety settings' }));

    expect(app.last('settings_save_safety')?.safety.autoApproveWrites).toBe(true);
  });

  it('turning something off needs no question', () => {
    const app = base();
    fireEvent.click(screen.getByLabelText('Save file changes without asking'));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, allow it' }));

    fireEvent.click(screen.getByLabelText('Save file changes without asking'));
    fireEvent.click(screen.getByRole('button', { name: 'Save safety settings' }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(app.last('settings_save_safety')?.safety.autoApproveWrites).toBe(false);
    // The old value for reads is passed back as it was.
    expect(app.last('settings_save_safety')?.safety.autoApproveReads).toBe(true);
  });

  it('refuses a bad time limit and sends nothing', () => {
    const app = base();

    fireEvent.change(screen.getByLabelText(/Longest a command may run/), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save safety settings' }));

    expect(screen.getByRole('alert').textContent).toMatch(/1 to 3600/);
    expect(app.last('settings_save_safety')).toBeUndefined();
  });

  it('sends the patterns one per line without blanks, then says Saved, and hides it after an edit', () => {
    const app = base();
    fireEvent.change(screen.getByLabelText(/Test file patterns/), {
      target: { value: ' a/** \n\n b/** ' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save safety settings' }));

    const sent = app.last('settings_save_safety');
    expect(sent?.safety.testPathGlobs).toEqual(['a/**', 'b/**']);
    app.receive({ type: 'settings_done', n: sent?.n, ok: true });
    expect(screen.getByRole('status').textContent).toBe('Saved.');
    fireEvent.change(screen.getByLabelText(/Test file patterns/), {
      target: { value: 'c' },
    });
    expect(screen.queryByText('Saved.')).toBeNull();
  });
});

describe('settings: budget', () => {
  const base = () => {
    const app = start();
    app.state();
    return app;
  };

  it('starts from the saved limits', () => {
    base();

    expect((screen.getByLabelText('Most steps per run') as HTMLInputElement).value).toBe(
      '25',
    );
    expect((screen.getByLabelText('Retries per task') as HTMLInputElement).value).toBe(
      '3',
    );
  });

  it.each([
    ['Most steps per run', '0', /from 1 to 1000/],
    ['Retries per task', '99', /from 0 to 20/],
    ['Most tokens per run', '-5', /whole number/],
    ['Most money per run (US dollars)', 'lots', /dollars/],
  ])('refuses %s = %s', (label, value, message) => {
    const app = base();

    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));

    expect(screen.getByRole('alert').textContent).toMatch(message);
    expect(app.last('settings_save_budget')).toBeUndefined();
  });

  it('sends numbers, treating an empty limit as none', () => {
    const app = base();

    fireEvent.change(screen.getByLabelText('Most tokens per run'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Most money per run (US dollars)'), {
      target: { value: '2.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));

    expect(app.last('settings_save_budget')?.budget).toEqual({
      maxTokensPerRun: 0,
      maxCostUsdPerRun: 2.5,
      maxIterations: 25,
      maxRetriesPerTask: 3,
    });
  });
});

describe('settings: export and import', () => {
  const base = () => {
    const app = start();
    app.state();
    return app;
  };
  const paste = (value: string) =>
    fireEvent.change(screen.getByLabelText(/Paste exported settings/), {
      target: { value },
    });

  it('asks for an export and shows the text, never a key', () => {
    const app = base();

    fireEvent.click(screen.getByRole('button', { name: 'Export settings' }));
    app.receive({
      type: 'settings_exported',
      n: app.last('settings_export')?.n,
      text: '{"karigarConfigVersion":1}',
    });

    expect((screen.getByLabelText(/Copy this text/) as HTMLTextAreaElement).value).toBe(
      '{"karigarConfigVersion":1}',
    );
    expect(screen.getByText(/never holds API keys/)).toBeTruthy();
  });

  it('cannot Check or Apply an empty box', () => {
    base();

    expect(
      (screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('checks first, shows what would change, and applies only that exact text', () => {
    const app = base();
    paste('{"x":1}');

    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(app.last('settings_import')).toMatchObject({ text: '{"x":1}', apply: false });
    app.receive({
      type: 'settings_imported',
      n: 1,
      ok: true,
      applied: false,
      summary: ['Provider a: sends your code to https://a.example'],
    });

    expect(screen.getByText(/sends your code to https:\/\/a.example/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    paste('{"x":2}');
    expect(
      (screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('applies after a good check', () => {
    const app = base();
    paste('{"x":1}');
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    app.receive({
      type: 'settings_imported',
      n: 1,
      ok: true,
      applied: false,
      summary: ['ok'],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(app.last('settings_import')).toMatchObject({ apply: true });
    app.receive({
      type: 'settings_imported',
      n: 2,
      ok: true,
      applied: true,
      summary: ['ok'],
    });
    expect(screen.getByText('Imported.')).toBeTruthy();
  });

  it('shows why a file was refused', () => {
    const app = base();
    paste('nonsense');
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    app.receive({
      type: 'settings_imported',
      n: 1,
      ok: false,
      applied: false,
      summary: [],
      message: 'That is not valid JSON.',
    });

    expect(screen.getByRole('alert').textContent).toBe('That is not valid JSON.');
    expect(
      (screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('settings: typed edits survive other saves', () => {
  it('keeps a half-typed budget when another part of the settings is saved', () => {
    const app = start();
    app.state();
    fireEvent.change(screen.getByLabelText('Most steps per run'), {
      target: { value: '77' },
    });

    app.general({ roles: { planner: '' } });

    expect((screen.getByLabelText('Most steps per run') as HTMLInputElement).value).toBe(
      '77',
    );
  });

  it('takes in new saved values when they really changed (for example after an import)', () => {
    const app = start();
    app.state();

    app.general({
      budget: {
        maxTokensPerRun: 0,
        maxCostUsdPerRun: 0,
        maxIterations: 40,
        maxRetriesPerTask: 3,
      },
    });

    expect((screen.getByLabelText('Most steps per run') as HTMLInputElement).value).toBe(
      '40',
    );
  });

  it('moves focus to the question when a risky switch is turned on', () => {
    const app = start();
    app.state();

    fireEvent.click(screen.getByLabelText('Run read-only commands without asking'));

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Keep asking' }),
    );
  });
});

describe('settings plug-ins', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('lists the servers and asks the extension to add or manage them', () => {
    const app = start();
    app.state();
    app.receive({
      type: 'settings_plugins',
      servers: [
        { name: 'figma', enabled: true, kind: 'address' },
        { name: 'playwright', enabled: false, kind: 'program' },
      ],
    });

    expect(screen.getByText('figma')).toBeTruthy();
    expect(screen.getByText(/program on this computer · off/)).toBeTruthy();
    press('Add a server');
    press('Manage servers');

    expect(app.posted.filter((m) => m.type === 'settings_plugins')).toEqual([
      { type: 'settings_plugins', action: 'add' },
      { type: 'settings_plugins', action: 'manage' },
    ]);
  });

  it('says so and offers only Add when there is no server', () => {
    const app = start();
    app.state();
    app.receive({ type: 'settings_plugins', servers: [] });

    expect(screen.getByText(/No server yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage servers' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add a server' })).toBeTruthy();
  });
});
