import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bridge } from '../bridge';
import type { Imported } from './TransferPanel';
import {
  parseSettingsToWebview,
  type BudgetInput,
  type PluginView,
  type SafetyInput,
  type SaveProviderInput,
  type SettingsToHost,
  type SettingsToWebview,
} from '../settingsProtocol';

export type SettingsState = Extract<SettingsToWebview, { type: 'settings_state' }>;
export type TestResult = Extract<SettingsToWebview, { type: 'settings_test_result' }>;
export type ModelsResult = Extract<SettingsToWebview, { type: 'settings_models_result' }>;
export type GeneralState = Extract<SettingsToWebview, { type: 'settings_general' }>;
export type Role = Extract<SettingsToHost, { type: 'settings_save_role' }>['role'];
export type Done = Extract<SettingsToWebview, { type: 'settings_done' }>;

export type Check = { status: 'running' } | ({ status: 'done' } & TestResult);
export type ModelList =
  | { status: 'running' }
  | { status: 'done'; ok: boolean; models: string[]; message?: string };

function without<T>(all: Record<string, T>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
}

/**
 * Holds what the settings tab shows. The tab never keeps a key: it is passed
 * straight to the extension, and the tab only learns "saved or not".
 */
export function useSettings(bridge: Bridge<SettingsToHost>) {
  const [state, setState] = useState<SettingsState | undefined>(undefined);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [lists, setLists] = useState<Record<string, ModelList>>({});
  const [done, setDone] = useState<Done | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [general, setGeneral] = useState<GeneralState | undefined>(undefined);
  const [exported, setExported] = useState<string | undefined>(undefined);
  const [imported, setImported] = useState<Imported | undefined>(undefined);
  const [plugins, setPlugins] = useState<PluginView[] | undefined>(undefined);
  const counter = useRef(0);
  // Which question each answer belongs to, so an old answer never replaces a newer one.
  const latest = useRef<Record<string, number>>({});

  useEffect(() => {
    const stop = bridge.subscribe((data) => {
      const message = parseSettingsToWebview(data);
      if (!message) return;
      switch (message.type) {
        case 'settings_state':
          setState(message);
          break;
        case 'settings_plugins':
          setPlugins(message.servers);
          break;
        case 'settings_general':
          setGeneral(message);
          break;
        case 'settings_exported':
          setExported(message.text);
          break;
        case 'settings_imported':
          setImported({
            ok: message.ok,
            applied: message.applied,
            summary: message.summary,
            message: message.message,
          });
          break;
        case 'settings_done':
          setDone(message);
          setSaving(false);
          break;
        case 'settings_test_result':
          if (latest.current[`test:${message.id}`] === message.n) {
            setChecks((all) => ({
              ...all,
              [message.id]: { status: 'done', ...message },
            }));
          }
          break;
        case 'settings_models_result':
          if (latest.current[`models:${message.id}`] === message.n) {
            setLists((all) => ({
              ...all,
              [message.id]: {
                status: 'done',
                ok: message.ok,
                models: message.models,
                message: message.message,
              },
            }));
          }
          break;
      }
    });
    bridge.post({ type: 'settings_load' });
    return stop;
  }, [bridge]);

  const next = () => ++counter.current;
  /** An old test result or model list says nothing about a changed provider. */
  const forget = (id: string) => {
    delete latest.current[`test:${id}`];
    delete latest.current[`models:${id}`];
    setChecks((all) => without(all, id));
    setLists((all) => without(all, id));
  };
  const clearDone = useCallback(() => setDone(undefined), []);

  const save = useCallback(
    (input: SaveProviderInput): number => {
      const n = next();
      setSaving(true);
      setDone(undefined);
      if (input.id) forget(input.id);
      bridge.post({ type: 'settings_save_provider', n, input });
      return n;
    },
    [bridge],
  );

  const remove = useCallback(
    (id: string): number => {
      const n = next();
      setDone(undefined);
      forget(id);
      bridge.post({ type: 'settings_remove_provider', n, id });
      return n;
    },
    [bridge],
  );

  const test = useCallback(
    (id: string, allowInsecure = false) => {
      const n = next();
      latest.current[`test:${id}`] = n;
      setChecks((all) => ({ ...all, [id]: { status: 'running' } }));
      bridge.post({
        type: 'settings_test',
        n,
        id,
        ...(allowInsecure && { allowInsecure }),
      });
    },
    [bridge],
  );

  const fetchModels = useCallback(
    (id: string) => {
      const n = next();
      latest.current[`models:${id}`] = n;
      setLists((all) => ({ ...all, [id]: { status: 'running' } }));
      bridge.post({ type: 'settings_models', n, id });
    },
    [bridge],
  );

  /** Saves from a form that shows its own "Saved"; returns the number to watch for. */
  const send = useCallback(
    (message: SettingsToHost & { n: number }): number => {
      setDone(undefined);
      bridge.post(message);
      return message.n;
    },
    [bridge],
  );

  const saveRole = useCallback(
    (role: Role, choice: string) =>
      send({ type: 'settings_save_role', n: next(), role, choice }),
    [send],
  );
  const saveSafety = useCallback(
    (safety: SafetyInput) => send({ type: 'settings_save_safety', n: next(), safety }),
    [send],
  );
  const saveBudget = useCallback(
    (budget: BudgetInput) => send({ type: 'settings_save_budget', n: next(), budget }),
    [send],
  );
  const exportConfig = useCallback(
    () => bridge.post({ type: 'settings_export', n: next() }),
    [bridge],
  );
  const importConfig = useCallback(
    (text: string, apply: boolean) => {
      setImported(undefined);
      bridge.post({ type: 'settings_import', n: next(), text, apply });
    },
    [bridge],
  );

  const openPlugins = useCallback(
    (action: 'add' | 'manage') => bridge.post({ type: 'settings_plugins', action }),
    [bridge],
  );

  const saveModel = useCallback(
    (input: {
      providerId: string;
      model: string;
      toolStrategy: 'auto' | 'native' | 'xml';
      contextWindow?: number;
    }): number => {
      const n = next();
      setSaving(true);
      setDone(undefined);
      bridge.post({ type: 'settings_save_model', n, ...input });
      return n;
    },
    [bridge],
  );

  return {
    state,
    checks,
    lists,
    done,
    saving,
    general,
    plugins,
    openPlugins,
    exported,
    imported,
    saveRole,
    saveSafety,
    saveBudget,
    exportConfig,
    importConfig,
    clearDone,
    save,
    remove,
    test,
    fetchModels,
    saveModel,
  };
}
