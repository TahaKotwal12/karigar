import * as vscode from 'vscode';
import type { SettingsPort } from '../core/ports';

/**
 * Reads and writes the user's own settings only. A project's .vscode/settings.json
 * is deliberately ignored: a downloaded project must not be able to choose where
 * your code and key are sent, or loosen the safety rules.
 */
export class VsCodeSettings implements SettingsPort {
  get(key: string): unknown {
    const found = vscode.workspace.getConfiguration('karigar').inspect(key);
    return found?.globalValue ?? found?.defaultValue;
  }

  async update(key: string, value: unknown): Promise<void> {
    await vscode.workspace
      .getConfiguration('karigar')
      .update(key, value, vscode.ConfigurationTarget.Global);
  }
}
