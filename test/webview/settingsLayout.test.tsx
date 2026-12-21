// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../../webview/src/bridge';
import { SettingsApp } from '../../webview/src/settings/SettingsApp';
import type { SettingsToHost } from '../../webview/src/settingsProtocol';

afterEach(cleanup);

function start() {
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge<SettingsToHost> = {
    post: () => undefined,
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  render(<SettingsApp bridge={bridge} />);
  act(() =>
    listeners.forEach((fn) =>
      fn({
        type: 'settings_state',
        presets: [],
        providers: [],
        models: [],
        problems: [],
      }),
    ),
  );
}

const SECTIONS = [
  'Your providers',
  'Add a provider',
  'Which model does what',
  'Plug-ins (MCP)',
  'Safety',
  'Budget',
  'Export and import',
];

describe('the settings page layout', () => {
  it('puts adding a provider right after your providers', () => {
    start();

    const headings = screen.getAllByRole('heading', { level: 2 });

    expect(headings.map((h) => h.textContent)).toEqual(SECTIONS);
  });

  it('offers a link to every section, and each link leads somewhere', () => {
    start();

    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    const links = within(nav).getAllByRole('link');

    expect(links.map((a) => a.textContent)).toEqual(SECTIONS);
    for (const link of links) {
      const target = document.querySelector(link.getAttribute('href') ?? '#none');
      expect(target?.querySelector('h2')?.textContent).toBe(link.textContent);
    }
  });

  it('moves the keyboard to the section when its link is used', () => {
    start();

    act(() => screen.getByRole('link', { name: 'Safety' }).click());

    expect(document.activeElement?.textContent).toBe('Safety');
  });
});
