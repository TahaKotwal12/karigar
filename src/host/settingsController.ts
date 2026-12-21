/**
 * Talks to the settings tab. Checks every message from the tab, hands the work to
 * the settings service, and sends back only the safe views (never a key).
 */
import type { SettingsService } from '../core/settings';
import {
  parseSettingsToHost,
  parseSettingsToWebview,
  type PluginView,
  type SettingsToWebview,
} from '../../webview/src/settingsProtocol';

export interface SettingsControllerOptions {
  log?: (error: unknown) => void;
  /** The plug-in servers and their menus. */
  plugins?: {
    list(): PluginView[];
    add(): Promise<void>;
    manage(): Promise<void>;
  };
}

export class SettingsController {
  private post: (message: SettingsToWebview) => void = () => undefined;
  private readonly runs = new Set<AbortController>();

  constructor(
    private readonly service: SettingsService,
    private readonly options: SettingsControllerOptions = {},
  ) {}

  /** Returns a function that disconnects the tab and cancels its running checks. */
  attach(post: (message: SettingsToWebview) => void): () => void {
    this.post = (message) => {
      // Anything that does not fit the schema (for example a stray field) is not sent.
      if (parseSettingsToWebview(message)) post(message);
    };
    return () => {
      this.post = () => undefined;
      for (const run of this.runs) run.abort();
    };
  }

  receive(data: unknown): void {
    const message = parseSettingsToHost(data);
    if (!message) return;
    void this.handle(message).catch((error: unknown) => {
      this.options.log?.(error);
      this.fail(message);
    });
  }

  /** The tab is waiting for an answer: give it a plain one, never the error text. */
  private fail(message: NonNullable<ReturnType<typeof parseSettingsToHost>>): void {
    const text = 'Something went wrong. Nothing was lost; try again.';
    if (
      message.type === 'settings_save_provider' ||
      message.type === 'settings_save_model' ||
      message.type === 'settings_save_role' ||
      message.type === 'settings_save_safety' ||
      message.type === 'settings_save_budget' ||
      message.type === 'settings_remove_provider'
    ) {
      this.post({ type: 'settings_done', n: message.n, ok: false, message: text });
    } else if (message.type === 'settings_import') {
      this.post({
        type: 'settings_imported',
        n: message.n,
        ok: false,
        applied: false,
        summary: [],
        message: text,
      });
    } else if (message.type === 'settings_test') {
      this.post({
        type: 'settings_test_result',
        n: message.n,
        id: message.id,
        ok: false,
        message: text,
      });
    } else if (message.type === 'settings_models') {
      this.post({
        type: 'settings_models_result',
        n: message.n,
        id: message.id,
        ok: false,
        models: [],
        message: text,
      });
    }
  }

  private async sendState(): Promise<void> {
    this.post({ type: 'settings_state', ...(await this.service.view()) });
    this.post({ type: 'settings_general', ...this.service.generalView() });
    this.sendPlugins();
  }

  private sendPlugins(): void {
    const servers = this.options.plugins?.list() ?? [];
    this.post({ type: 'settings_plugins', servers });
  }

  private async handle(message: NonNullable<ReturnType<typeof parseSettingsToHost>>) {
    switch (message.type) {
      case 'settings_load':
        return this.sendState();
      case 'settings_plugins':
        await this.options.plugins?.[message.action]();
        return this.sendPlugins();
      case 'settings_save_provider': {
        const result = await this.service.saveProvider(message.input);
        this.post({
          type: 'settings_done',
          n: message.n,
          ok: result.ok,
          ...(!result.ok && { message: result.message }),
        });
        return this.sendState();
      }
      case 'settings_save_model': {
        const { n } = message;
        const result = await this.service.saveModelOverride({
          providerId: message.providerId,
          model: message.model,
          toolStrategy: message.toolStrategy,
          contextWindow: message.contextWindow,
        });
        this.post({
          type: 'settings_done',
          n,
          ok: result.ok,
          ...(!result.ok && { message: result.message }),
        });
        return this.sendState();
      }
      case 'settings_save_role':
      case 'settings_save_safety':
      case 'settings_save_budget': {
        const result =
          message.type === 'settings_save_role'
            ? await this.service.saveRole(message.role, message.choice)
            : message.type === 'settings_save_safety'
              ? await this.service.saveSafety(message.safety)
              : await this.service.saveBudget(message.budget);
        this.post({
          type: 'settings_done',
          n: message.n,
          ok: result.ok,
          ...(!result.ok && { message: result.message }),
        });
        return this.sendState();
      }
      case 'settings_export':
        this.post({
          type: 'settings_exported',
          n: message.n,
          text: this.service.exportText(),
        });
        return;
      case 'settings_import': {
        const result = await this.service.importText(message.text, message.apply);
        this.post({
          type: 'settings_imported',
          n: message.n,
          ok: result.ok,
          applied: result.ok && result.applied,
          summary: result.ok ? result.summary : [],
          ...(!result.ok && { message: result.message }),
        });
        if (result.ok && result.applied) await this.sendState();
        return;
      }
      case 'settings_remove_provider': {
        const result = await this.service.removeProvider(message.id);
        this.post({
          type: 'settings_done',
          n: message.n,
          ok: result.ok,
          ...(!result.ok && { message: result.message }),
        });
        return this.sendState();
      }
      case 'settings_test': {
        const run = this.start();
        try {
          const result = await this.service.testConnection(message.id, {
            allowInsecure: message.allowInsecure,
            signal: run.signal,
          });
          this.post({
            type: 'settings_test_result',
            n: message.n,
            id: message.id,
            ...result,
          });
        } finally {
          this.runs.delete(run);
        }
        return;
      }
      case 'settings_models': {
        const run = this.start();
        try {
          const result = await this.service.listModels(message.id, run.signal);
          this.post({
            type: 'settings_models_result',
            n: message.n,
            id: message.id,
            ok: result.ok,
            models: result.ok ? result.models : [],
            ...(!result.ok && { message: result.message }),
          });
        } finally {
          this.runs.delete(run);
        }
        return;
      }
    }
  }

  private start(): AbortController {
    const run = new AbortController();
    this.runs.add(run);
    return run;
  }
}
