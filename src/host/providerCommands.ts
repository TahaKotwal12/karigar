/** "Karigar: Set API Key" and "Karigar: Test Provider Connection". */
import * as vscode from 'vscode';
import { insecureUrl, secretKeyFor, type ProviderProfile } from '../core/config';
import { AbortedError, AuthError, NetworkError, ProviderError } from '../core/errors';
import type { Logger } from '../core/logger';
import type { SecretsPort, SettingsPort } from '../core/ports';
import { createProvider } from '../core/providers/factory';
import { PRESETS } from '../core/providers/presets';
import type { ConnectionResult, LLMProvider } from '../core/providers/types';
import { guarded } from './guarded';
import { pickProvider, saveModel } from './providerPicker';

export interface ProviderDeps {
  settings: SettingsPort;
  secrets: SecretsPort;
  logger?: Logger;
}

const CHOOSE = 'Choose model';

export function setApiKey({ settings, secrets }: ProviderDeps): Promise<void> {
  return guarded(async () => {
    const profile = await pickProvider(settings);
    if (!profile) return;
    const preset = PRESETS.find((p) => p.id === profile.presetId);
    if (preset?.authStyle === 'none' && preset.adapter === profile.adapter) {
      void vscode.window.showInformationMessage(`Karigar: ${profile.id} needs no key.`);
      return;
    }
    // Fails early on an unusable address, before the key is typed.
    const name = secretKeyFor(profile);
    const key = await vscode.window.showInputBox({
      prompt: `API key for ${profile.id} (${new URL(profile.baseUrl).host}). Leave empty to remove it.`,
      password: true,
      ignoreFocusOut: true,
    });
    if (key === undefined) return;
    if (key.trim()) await secrets.store(name, key.trim());
    else await secrets.delete(name);
    const done = key.trim() ? 'saved securely' : 'removed';
    void vscode.window.showInformationMessage(`Karigar: key ${done} for ${profile.id}.`);
  });
}

/** Runs `work` with a progress notification the user can cancel. */
function withProgress<T>(title: string, work: (signal: AbortSignal) => Promise<T>) {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title, cancellable: true },
    async (_progress, token) => {
      const controller = new AbortController();
      const listener = token.onCancellationRequested(() => controller.abort());
      try {
        return await work(controller.signal);
      } finally {
        listener.dispose();
      }
    },
  );
}

async function allowUnencrypted(profile: ProviderProfile): Promise<boolean> {
  if (!insecureUrl(profile.baseUrl)) return true;
  const answer = await vscode.window.showWarningMessage(
    'Karigar: this address is not encrypted (http), so others on the way could read your key and code.',
    { modal: true },
    'Send anyway',
  );
  return answer === 'Send anyway';
}

function explain(
  profile: ProviderProfile,
  result: ConnectionResult,
  hasKey: boolean,
): string {
  if (result.ok) return `Karigar: ${profile.id} works.`;
  const { error } = result;
  const missing = error instanceof ProviderError && error.status === 404;
  let hint = missing ? ' Check the model name and the address.' : '';
  if (error instanceof AuthError && !hasKey) {
    hint = ' No key is saved for this address: run "Karigar: Set API Key".';
  }
  return `Karigar: ${profile.id} did not work. ${error.userMessage}${hint}`;
}

async function chooseModel(
  provider: LLMProvider,
  profile: ProviderProfile,
  settings: SettingsPort,
): Promise<void> {
  const models = await withProgress('Karigar: reading the model list', async (signal) => {
    if (!provider.listModels) throw new NetworkError();
    return provider.listModels(signal);
  });
  if (!models.length) {
    void vscode.window.showInformationMessage(
      `Karigar: ${profile.id} listed no models. Type the name in settings.`,
    );
    return;
  }
  const choice = await vscode.window.showQuickPick(
    models.map((m) => ({ label: m.id })),
    { placeHolder: `Model for ${profile.id}` },
  );
  if (!choice) return;
  await saveModel(settings, profile.id, choice.label);
  void vscode.window.showInformationMessage(
    `Karigar: ${profile.id} now uses ${choice.label}.`,
  );
}

export function testProvider({ settings, secrets, logger }: ProviderDeps): Promise<void> {
  return guarded(async () => {
    const profile = await pickProvider(settings);
    if (!profile || !(await allowUnencrypted(profile))) return;
    const provider = await createProvider(profile, secrets, { logger });
    const result = await withProgress(`Karigar: testing ${profile.id}`, (signal) =>
      provider.testConnection(signal),
    );
    if (!result.ok && result.error instanceof AbortedError) return;
    const hasKey = Boolean(await secrets.get(secretKeyFor(profile)));
    const show = result.ok
      ? vscode.window.showInformationMessage
      : vscode.window.showErrorMessage;
    const answer = await show(explain(profile, result, hasKey), CHOOSE);
    if (answer === CHOOSE) await chooseModel(provider, profile, settings);
  });
}
