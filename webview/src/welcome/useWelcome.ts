import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bridge } from '../bridge';
import type { ToHost } from '../protocol';
import {
  parseSettingsToWebview,
  type PresetView,
  type ProviderView,
  type SettingsToHost,
} from '../settingsProtocol';

export const SAMPLE_TASK = 'Explain this project';

export type Step = 'pick' | 'details' | 'working' | 'ready';

export interface Details {
  baseUrl: string;
  defaultModel: string;
  /** Typed once; passed straight to the extension and never kept here. */
  key: string;
}

/**
 * The first-run flow: choose a provider, fill in the details, save and test,
 * then offer a sample task. The tab keeps no key after sending it.
 */
export function useWelcome(bridge: Bridge<ToHost | SettingsToHost>) {
  const [presets, setPresets] = useState<PresetView[]>([]);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState<Step>('pick');
  const [presetId, setPresetId] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [working, setWorking] = useState<'saving' | 'testing' | undefined>(undefined);
  const [dismissed, setDismissed] = useState(false);
  // Decided once, when the first settings arrive: only a truly empty setup gets the welcome.
  const [needsSetup, setNeedsSetup] = useState(false);
  const counter = useRef(0);
  const saveN = useRef<number | undefined>(undefined);
  const testN = useRef<number | undefined>(undefined);
  const awaiting = useRef<{ presetId: string; baseUrl: string } | undefined>(undefined);
  const savedId = useRef<{ id: string; presetId: string } | undefined>(undefined);
  // What was sent, used once the extension says the save worked.
  const pending = useRef<{ presetId: string; baseUrl: string } | undefined>(undefined);
  const first = useRef(true);

  useEffect(() => {
    const post = (message: SettingsToHost) => bridge.post(message);
    const stop = bridge.subscribe((data) => {
      const incoming = parseSettingsToWebview(data);
      if (!incoming) return;
      if (incoming.type === 'settings_state') {
        setPresets(incoming.presets);
        setProviders(incoming.providers);
        setLoaded(true);
        if (first.current) {
          first.current = false;
          setNeedsSetup(incoming.providers.length === 0);
        }
        const want = awaiting.current;
        if (want) {
          awaiting.current = undefined;
          const found = [...incoming.providers]
            .reverse()
            .find((p) => p.presetId === want.presetId && p.baseUrl === want.baseUrl);
          if (found) {
            savedId.current = { id: found.id, presetId: found.presetId };
            const n = ++counter.current;
            testN.current = n;
            setWorking('testing');
            post({ type: 'settings_test', n, id: found.id });
          } else {
            setWorking(undefined);
            setMessage(
              'The provider was saved but could not be found again. Open Settings.',
            );
          }
        }
      } else if (incoming.type === 'settings_done' && incoming.n === saveN.current) {
        saveN.current = undefined;
        if (incoming.ok) {
          // Only now wait for the new list: an older reply must not be mistaken for it.
          awaiting.current = pending.current;
        } else {
          awaiting.current = undefined;
          setWorking(undefined);
          setMessage(incoming.message ?? 'That could not be saved. Try again.');
        }
      } else if (
        incoming.type === 'settings_test_result' &&
        incoming.n === testN.current
      ) {
        testN.current = undefined;
        setWorking(undefined);
        if (incoming.ok) {
          setMessage(incoming.message);
          setStep('ready');
        } else {
          setMessage(
            incoming.needsConsent
              ? `${incoming.message} Open Karigar Settings to test this address.`
              : incoming.message,
          );
        }
      }
    });
    post({ type: 'settings_load' });
    return stop;
  }, [bridge]);

  const choose = useCallback((id: string) => {
    // A provider saved for another kind must never be overwritten by this one.
    if (savedId.current && savedId.current.presetId !== id) savedId.current = undefined;
    setPresetId(id);
    setMessage(undefined);
    setStep('details');
  }, []);

  const back = useCallback(() => {
    setMessage(undefined);
    setStep('pick');
  }, []);

  const submit = useCallback(
    (details: Details) => {
      // Enter in a field can submit while a save or test is running.
      if (!presetId || saveN.current !== undefined || testN.current !== undefined) return;
      if (awaiting.current) return;
      const n = ++counter.current;
      saveN.current = n;
      const baseUrl = details.baseUrl.trim();
      pending.current = { presetId, baseUrl };
      setMessage(undefined);
      setWorking('saving');
      const key = details.key.trim();
      bridge.post({
        type: 'settings_save_provider',
        n,
        input: {
          ...(savedId.current && { id: savedId.current.id }),
          presetId,
          baseUrl,
          defaultModel: details.defaultModel.trim(),
          ...(key && { key }),
        },
      });
    },
    [bridge, presetId],
  );

  const startSample = useCallback(() => {
    bridge.post({ type: 'send', text: SAMPLE_TASK });
    setDismissed(true);
  }, [bridge]);

  const skip = useCallback(() => setDismissed(true), []);

  return {
    show: loaded && needsSetup && !dismissed,
    presets,
    providers,
    step,
    preset: presets.find((p) => p.id === presetId),
    message,
    working,
    choose,
    back,
    submit,
    startSample,
    skip,
  };
}
