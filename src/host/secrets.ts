import type * as vscode from 'vscode';
import type { SecretsPort } from '../core/ports';

/** API keys, kept by VS Code in the operating system's protected storage. */
export class VsCodeSecrets implements SecretsPort {
  constructor(
    private readonly storage: Pick<vscode.SecretStorage, 'get' | 'store' | 'delete'>,
  ) {}

  async get(key: string): Promise<string | undefined> {
    return this.storage.get(key);
  }

  async store(key: string, value: string): Promise<void> {
    await this.storage.store(key, value);
  }

  async delete(key: string): Promise<void> {
    await this.storage.delete(key);
  }
}
