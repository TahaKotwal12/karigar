// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { ToHost } from '../../webview/src/protocol';
import type { SettingsToHost } from '../../webview/src/settingsProtocol';

afterEach(cleanup);

const KEY = 'sk-welcome-SECRET-12345';

const preset = (extra: Record<string, unknown>) => ({
  adapter: 'openai-compatible',
  needsKey: true,
  notes: 'A note.',
  docsUrl: '',
  defaultModels: ['m1'],
  supportsModelList: true,
  baseUrl: 'https://x.example/v1',
  ...extra,
});
const presets = [
  preset({ id: 'groq', label: 'Groq' }),
  preset({
    id: 'ollama',
    label: 'Ollama (on this computer)',
    needsKey: false,
    baseUrl: 'http://localhost:11434/v1',
    freeTier: 'Free: the model runs on your own computer.',
    defaultModels: ['qwen3:8b'],
  }),
  preset({
    id: 'openrouter',
    label: 'OpenRouter',
    freeTier: 'Models ending in ":free" cost nothing.',
  }),
  preset({
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    baseUrl: '',
    defaultModels: [],
  }),
];

function start() {
  const posted: (ToHost | SettingsToHost)[] = [];
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge<ToHost | SettingsToHost> = {
    post: (message) => posted.push(message),
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: (next) => next,
  };
  const view = render(<App bridge={bridge} />);
  const receive = (message: Record<string, unknown>) =>
    act(() => listeners.forEach((fn) => fn(message)));
  const chat = () => receive({ type: 'state', items: [], running: false });
  const settings = (providers: unknown[] = []) =>
    receive({ type: 'settings_state', presets, providers, models: [], problems: [] });
  const last = <T extends string>(type: T) =>
    posted.filter((m) => m.type === type).at(-1) as
      Extract<ToHost | SettingsToHost, { type: T }> | undefined;
  return { ...view, posted, receive, chat, settings, last };
}

const provider = (extra: Record<string, unknown> = {}) => ({
  id: 'groq',
  presetId: 'groq',
  label: 'Groq',
  baseUrl: 'https://x.example/v1',
  adapter: 'openai-compatible',
  defaultModel: 'm1',
  needsKey: true,
  hasKey: true,
  insecure: false,
  ...extra,
});

describe('first-run welcome', () => {
  it('asks the extension for the settings and shows nothing until they arrive', () => {
    const app = start();
    app.chat();

    expect(app.posted).toContainEqual({ type: 'settings_load' });
    expect(screen.queryByText('Welcome to Karigar')).toBeNull();
  });

  it('shows free options first with their hint, and the rest behind a button', () => {
    const app = start();
    app.chat();
    app.settings();

    expect(screen.getByText('Welcome to Karigar')).toBeTruthy();
    expect(screen.getAllByText('Free option')).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: 'Ollama (on this computer)' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Groq' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'More providers' }));

    expect(screen.getByRole('button', { name: 'Groq' })).toBeTruthy();
  });

  it('is not shown to someone who already has a provider', () => {
    const app = start();
    app.chat();
    app.settings([provider()]);

    expect(screen.queryByText('Welcome to Karigar')).toBeNull();
    expect(screen.getByText(/Ask Karigar about your code/)).toBeTruthy();
  });

  it('can be skipped', () => {
    const app = start();
    app.chat();
    app.settings();

    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));

    expect(screen.queryByText('Welcome to Karigar')).toBeNull();
  });

  it('needs no key for a local provider and offers Back', () => {
    const app = start();
    app.chat();
    app.settings();

    fireEvent.click(screen.getByRole('button', { name: 'Ollama (on this computer)' }));

    expect(screen.queryByLabelText('API key')).toBeNull();
    expect(screen.getByText(/needs no key/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText(/Pick where the AI should run/)).toBeTruthy();
  });

  describe('details form', () => {
    const open = () => {
      const app = start();
      app.chat();
      app.settings();
      fireEvent.click(screen.getByRole('button', { name: 'More providers' }));
      fireEvent.click(screen.getByRole('button', { name: 'Groq' }));
      return app;
    };
    const submit = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Save and test' }));

    it.each([
      ['Server address', 'nonsense', /does not look like an address/],
      ['Server address', 'https://u:p@x.com', /No password/],
      ['Model name', ' ', /Type the model name/],
      ['API key', '', /Paste your key/],
      ['API key', 'a b', /no spaces/],
    ])('refuses %s = "%s" without sending anything', (label, value, message) => {
      const app = open();
      if (label !== 'API key') {
        fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } });
      }
      if (label !== 'API key' || value !== '') {
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      }

      submit();

      expect(screen.getByRole('alert').textContent).toMatch(message);
      expect(app.last('settings_save_provider')).toBeUndefined();
    });

    it('sends the key once with the save, and empties the box', () => {
      const app = open();

      fireEvent.change(screen.getByLabelText('API key'), {
        target: { value: ` ${KEY} ` },
      });
      submit();

      expect(app.last('settings_save_provider')?.input).toMatchObject({
        presetId: 'groq',
        key: KEY,
        baseUrl: 'https://x.example/v1',
      });
      expect((screen.getByLabelText('API key') as HTMLInputElement).value).toBe('');
      expect(app.container.innerHTML).not.toContain(KEY);
    });

    it('shows Saving while it waits and cannot be sent twice', () => {
      const app = open();
      fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } });

      submit();

      const button = screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(app.posted.filter((m) => m.type === 'settings_save_provider')).toHaveLength(
        1,
      );
    });

    it('shows why a save was refused and lets the user try again', () => {
      const app = open();
      fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } });
      submit();

      app.receive({
        type: 'settings_done',
        n: app.last('settings_save_provider')?.n,
        ok: false,
        message: 'The address must start with http://.',
      });

      expect(screen.getByRole('alert').textContent).toMatch(/must start with http/);
      expect(
        (screen.getByRole('button', { name: 'Save and test' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
  });

  describe('review fixes', () => {
    const fill = (app: ReturnType<typeof start>, name: string) => {
      fireEvent.click(screen.getByRole('button', { name }));
      fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } });
      fireEvent.click(screen.getByRole('button', { name: 'Save and test' }));
      return app;
    };

    it('does not send a second save when Enter is pressed while one is running', () => {
      const app = start();
      app.chat();
      app.settings();
      fireEvent.click(screen.getByRole('button', { name: 'More providers' }));
      fill(app, 'Groq');

      fireEvent.submit(screen.getByRole('form', { name: 'Set up Groq' }));

      expect(app.posted.filter((m) => m.type === 'settings_save_provider')).toHaveLength(
        1,
      );
    });

    it('does not overwrite the first provider when another kind is chosen after Back', () => {
      const app = start();
      app.chat();
      app.settings();
      fireEvent.click(screen.getByRole('button', { name: 'More providers' }));
      fill(app, 'Groq');
      app.receive({
        type: 'settings_done',
        n: app.last('settings_save_provider')?.n,
        ok: true,
      });
      app.settings([provider()]);
      app.receive({
        type: 'settings_test_result',
        n: app.last('settings_test')?.n,
        id: 'groq',
        ok: false,
        message: 'groq did not work.',
      });
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));

      fireEvent.click(screen.getByRole('button', { name: 'OpenRouter' }));
      fireEvent.change(screen.getByLabelText('API key'), {
        target: { value: 'other-key' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save and test' }));

      const input = app.last('settings_save_provider')?.input;
      expect(input?.presetId).toBe('openrouter');
      expect(input?.id).toBeUndefined();
    });

    it('is not fooled by an older settings reply arriving before the save is answered', () => {
      const app = start();
      app.chat();
      app.settings();
      fireEvent.click(screen.getByRole('button', { name: 'More providers' }));
      fill(app, 'Groq');

      app.settings();
      app.receive({
        type: 'settings_done',
        n: app.last('settings_save_provider')?.n,
        ok: true,
      });
      app.settings([provider()]);

      expect(app.last('settings_test')).toMatchObject({ id: 'groq' });
    });

    it('tells the user where to test a plain-http address', () => {
      const app = start();
      app.chat();
      app.settings();
      fireEvent.click(screen.getByRole('button', { name: 'More providers' }));
      fill(app, 'Groq');
      app.receive({
        type: 'settings_done',
        n: app.last('settings_save_provider')?.n,
        ok: true,
      });
      app.settings([provider({ insecure: true })]);

      app.receive({
        type: 'settings_test_result',
        n: app.last('settings_test')?.n,
        id: 'groq',
        ok: false,
        needsConsent: true,
        message: 'This address is not encrypted (http).',
      });

      expect(screen.getByRole('alert').textContent).toMatch(/Open Karigar Settings/);
    });
  });

  describe('the whole flow', () => {
    const toTesting = () => {
      const app = start();
      app.chat();
      app.settings();
      fireEvent.click(screen.getByRole('button', { name: 'More providers' }));
      fireEvent.click(screen.getByRole('button', { name: 'Groq' }));
      fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } });
      fireEvent.click(screen.getByRole('button', { name: 'Save and test' }));
      const saved = app.last('settings_save_provider');
      app.receive({ type: 'settings_done', n: saved?.n, ok: true });
      app.settings([provider()]);
      return app;
    };

    it('tests the saved provider, keeps the card up while the provider now exists, then offers the sample task', () => {
      const app = toTesting();

      expect(screen.getByRole('button', { name: 'Testing…' })).toBeTruthy();
      const asked = app.last('settings_test');
      expect(asked).toMatchObject({ id: 'groq' });
      app.receive({
        type: 'settings_test_result',
        n: asked?.n,
        id: 'groq',
        ok: true,
        message: 'groq works. It answered in 90 ms.',
      });

      expect(screen.getByRole('status').textContent).toMatch(/90 ms/);
      fireEvent.click(screen.getByRole('button', { name: 'Explain this project' }));
      expect(app.last('send')).toEqual({ type: 'send', text: 'Explain this project' });
      expect(screen.queryByText('Welcome to Karigar')).toBeNull();
    });

    it('shows a failed test in plain words and edits the same provider on the next try', () => {
      const app = toTesting();
      app.receive({
        type: 'settings_test_result',
        n: app.last('settings_test')?.n,
        id: 'groq',
        ok: false,
        message: 'groq did not work. The key was refused.',
      });

      expect(screen.getByRole('alert').textContent).toMatch(/key was refused/);
      expect(screen.queryByRole('button', { name: 'Explain this project' })).toBeNull();
      fireEvent.change(screen.getByLabelText('API key'), {
        target: { value: 'second-try' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save and test' }));

      expect(app.last('settings_save_provider')?.input).toMatchObject({
        id: 'groq',
        key: 'second-try',
      });
    });

    it('never sends the key in any message other than its own save', () => {
      const app = toTesting();

      const others = app.posted.filter((m) => m.type !== 'settings_save_provider');

      expect(JSON.stringify(others)).not.toContain(KEY);
      expect(app.container.innerHTML).not.toContain(KEY);
    });

    it('ignores a test answer that belongs to an older question', () => {
      const app = toTesting();

      app.receive({
        type: 'settings_test_result',
        n: (app.last('settings_test')?.n ?? 0) + 50,
        id: 'groq',
        ok: true,
        message: 'old answer',
      });

      expect(screen.queryByText('old answer')).toBeNull();
      expect(screen.getByRole('button', { name: 'Testing…' })).toBeTruthy();
    });
  });
});
