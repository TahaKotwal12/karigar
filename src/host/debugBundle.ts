/**
 * "Karigar: Export Debug Bundle": gather, show, ask, save. Nothing is written until
 * the person has seen the content and chosen to save it.
 */
import { buildBundle, type BundleInput } from '../core/diagnostics/bundle';
import { loadConfig, type KarigarConfig } from '../core/config';
import type { SettingsPort } from '../core/ports';
import type { AgentEvent } from '../core/types';

export interface BundleUi {
  /** Shows the text. Returns a way to read it again; undefined once closed. */
  preview(text: string): Promise<() => string | undefined>;
  confirm(): Promise<boolean>;
  pickFile(): Promise<string | undefined>;
  save(path: string, text: string): Promise<void>;
  tell(text: string): unknown;
}

export interface BundleSources {
  versions: BundleInput['versions'];
  settings: SettingsPort;
  /** Without this a saved key that looks like ordinary text stays visible. */
  learnKeys(config: KarigarConfig): Promise<void>;
  lastChat(): Promise<readonly AgentEvent[] | undefined>;
  lastRun(): Promise<BundleInput['pipeline']>;
  logs(): readonly string[];
  home: string;
  redact(text: string): string;
  log(error: unknown): void;
}

export async function collectBundle(sources: BundleSources): Promise<string> {
  const { settings } = sources;
  // A damaged chat or run must not stop a bug report about it.
  const attempt = async <T>(work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      sources.log(error);
      return undefined;
    }
  };
  const config = loadConfig(settings);
  await attempt(() => sources.learnKeys(config));
  const events = await attempt(() => sources.lastChat());
  return buildBundle({
    versions: sources.versions,
    config,
    settings: Object.fromEntries(
      ['testCommand', 'demoMode', 'logLevel'].map((key) => [key, settings.get(key)]),
    ),
    chat: events && { events },
    pipeline: await attempt(() => sources.lastRun()),
    logs: sources.logs(),
    home: sources.home,
    redact: sources.redact,
  });
}

export async function exportDebugBundle(
  make: () => Promise<string>,
  ui: BundleUi,
  log?: (error: unknown) => void,
): Promise<void> {
  try {
    const read = await ui.preview(await make());
    if (!(await ui.confirm())) return;
    const path = await ui.pickFile();
    if (!path) return;
    const text = read();
    if (text === undefined) {
      ui.tell('The preview was closed, so nothing was saved. Run the command again.');
      return;
    }
    await ui.save(path, text);
    ui.tell('Debug bundle saved. You can attach the file to your bug report.');
  } catch (error) {
    log?.(error);
    ui.tell(
      'The debug bundle could not be made or saved. Try again, and look at the Karigar output panel for details.',
    );
  }
}
