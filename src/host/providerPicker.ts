import * as vscode from 'vscode';
import {
  loadConfig,
  parseProviderProfile,
  usableBaseUrl,
  type ProviderProfile,
} from '../core/config';
import { ConfigError } from '../core/errors';
import type { SettingsPort } from '../core/ports';
import { PRESETS, type ProviderPreset } from '../core/providers/presets';

interface Choice extends vscode.QuickPickItem {
  profile?: ProviderProfile;
  preset?: ProviderPreset;
}

const rawList = (settings: SettingsPort): unknown[] => {
  const value = settings.get('providers');
  if (value === undefined) return [];
  // Writing here would destroy what the user typed.
  if (!Array.isArray(value)) throw new ConfigError();
  return value;
};

/** Changes one saved entry and leaves everything else exactly as typed. */
export async function saveModel(
  settings: SettingsPort,
  providerId: string,
  defaultModel: string,
): Promise<void> {
  const list = rawList(settings).map((entry) =>
    parseProviderProfile(entry)?.id === providerId
      ? { ...(entry as object), defaultModel }
      : entry,
  );
  await settings.update('providers', list);
}

async function ask(prompt: string, value: string): Promise<string | undefined> {
  const answer = await vscode.window.showInputBox({
    prompt,
    value,
    ignoreFocusOut: true,
  });
  return answer?.trim();
}

function freeId(base: string, taken: ProviderProfile[]): string {
  const ids = new Set(taken.map((p) => p.id));
  let candidate = base;
  for (let n = 2; ids.has(candidate); n++) candidate = `${base}-${n}`;
  return candidate;
}

async function addProvider(
  settings: SettingsPort,
  preset: ProviderPreset,
): Promise<ProviderProfile | undefined> {
  let { baseUrl } = preset;
  if (!baseUrl || baseUrl.includes('YOUR-')) {
    const typed = await ask('Server address (base URL)', baseUrl);
    if (!typed) return undefined;
    baseUrl = typed;
  }
  if (!usableBaseUrl(baseUrl)) {
    await vscode.window.showErrorMessage(
      'Karigar: the address must start with http:// or https:// and contain no password, "?" or "#". Run the command again with a corrected address.',
    );
    return undefined;
  }
  const model = await ask('Model name', preset.defaultModels[0] ?? '');
  if (model === undefined) return undefined;

  const entry = {
    id: freeId(preset.id, loadConfig(settings).providers),
    presetId: preset.id,
    baseUrl,
    adapter: preset.adapter,
    defaultModel: model,
  };
  await settings.update('providers', [...rawList(settings), entry]);
  return parseProviderProfile(entry);
}

/** The user picks a saved provider or sets up a new one. */
export async function pickProvider(
  settings: SettingsPort,
): Promise<ProviderProfile | undefined> {
  const { providers, problems } = loadConfig(settings);
  const skipped = problems.filter((p) => p.startsWith('karigar.providers'));
  if (skipped.length) {
    void vscode.window.showWarningMessage(`Karigar: ${skipped.join(' ')}`);
  }
  const saved: Choice[] = providers.map((profile) => ({
    label: profile.id,
    description: profile.baseUrl,
    profile,
  }));
  const fresh: Choice[] = PRESETS.map((preset) => ({
    label: `Add ${preset.label}`,
    description: preset.freeTier ?? preset.notes,
    preset,
  }));
  const choice = await vscode.window.showQuickPick([...saved, ...fresh], {
    placeHolder: 'Choose a provider',
    ignoreFocusOut: true,
  });
  if (choice?.preset) return addProvider(settings, choice.preset);
  return choice?.profile;
}
