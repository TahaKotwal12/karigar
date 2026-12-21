import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BUDGET, DEFAULT_SAFETY } from '../../src/core/config';
import { COMMAND_IDS, CHAT_VIEW_ID, DEV_COMMAND_IDS } from '../../src/host/ids';

interface Manifest {
  contributes: {
    viewsContainers: { activitybar: { id: string; icon: string }[] };
    views: Record<string, { id: string; type: string }[]>;
    commands: { command: string }[];
    configuration: {
      properties: Record<string, { default: unknown; scope: string }>;
    };
  };
}

const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Manifest;

describe('manifest', () => {
  it('declares the chat webview in the Karigar container when loaded', () => {
    const [container] = manifest.contributes.viewsContainers.activitybar;

    expect(container?.id).toBe('karigar');
    expect(existsSync(container?.icon ?? '')).toBe(true);
    expect(manifest.contributes.views['karigar']).toEqual([
      expect.objectContaining({ id: CHAT_VIEW_ID, type: 'webview' }),
    ]);
  });

  it('declares exactly the commands the code registers when loaded', () => {
    const declared = manifest.contributes.commands.map((c) => c.command);

    expect(declared).toEqual([
      ...Object.values(COMMAND_IDS),
      ...Object.values(DEV_COMMAND_IDS),
    ]);
  });

  it('lets no project override a setting when declared', () => {
    const { properties } = manifest.contributes.configuration;

    expect(Object.keys(properties)).toEqual(
      [
        'providers',
        'models',
        'roles',
        'safety',
        'mcpServers',
        'budget',
        'testCommand',
        'logLevel',
        'demoMode',
      ].map((k) => `karigar.${k}`),
    );
    expect(Object.values(properties).map((p) => p.scope)).toEqual(
      Array(9).fill('application'),
    );
    expect(properties['karigar.safety']?.default).toEqual(DEFAULT_SAFETY);
    expect(properties['karigar.budget']?.default).toEqual(DEFAULT_BUDGET);
  });
});
