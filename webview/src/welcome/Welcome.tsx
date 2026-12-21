import { useEffect, useId, useRef, useState } from 'react';
import { useReturnFocus } from '../a11y/useReturnFocus';
import type { PresetView } from '../settingsProtocol';
import { checkAddress, checkKey, checkModel } from '../settings/validate';
import { SAMPLE_TASK, type Details } from './useWelcome';

type Flow = ReturnType<typeof import('./useWelcome').useWelcome>;

/** Free options go first; the rest wait behind "More providers". */
const FRIENDLY = ['ollama', 'openrouter', 'gemini', 'lmstudio'];

function Pick({ flow }: { flow: Flow }) {
  const [more, setMore] = useState(false);
  const free = flow.presets.filter((p) => FRIENDLY.includes(p.id));
  const rest = flow.presets.filter((p) => !FRIENDLY.includes(p.id));
  const button = (p: PresetView) => (
    <li key={p.id} className={p.freeTier ? 'free' : undefined}>
      <button type="button" className="secondary" onClick={() => flow.choose(p.id)}>
        {p.label}
      </button>
      {p.freeTier && <span className="badge">Free option</span>}
      <span className="hint">{p.freeTier ?? p.notes}</span>
    </li>
  );
  return (
    <>
      <p>Pick where the AI should run. No account or email is needed by Karigar.</p>
      <ul className="presets">{free.map(button)}</ul>
      <button
        type="button"
        className="link"
        aria-expanded={more}
        onClick={() => setMore(!more)}
      >
        {more ? 'Fewer providers' : 'More providers'}
      </button>
      {more && <ul className="presets">{rest.map(button)}</ul>}
    </>
  );
}

function DetailsForm({ flow, preset }: { flow: Flow; preset: PresetView }) {
  const uid = useId();
  const remembered = useReturnFocus();
  const [address, setAddress] = useState(preset.baseUrl);
  const [model, setModel] = useState(preset.defaultModels[0] ?? '');
  const [key, setKey] = useState('');
  const [shown, setShown] = useState(false);
  const errors = {
    address: checkAddress(address),
    model: checkModel(model),
    key:
      checkKey(key) ?? (preset.needsKey && !key.trim() ? 'Paste your key.' : undefined),
  };
  const busy = flow.working !== undefined;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setShown(true);
    if (errors.address || errors.model || errors.key) return;
    const details: Details = { baseUrl: address, defaultModel: model, key };
    flow.submit(details);
    // The key leaves this form the moment it is sent.
    setKey('');
    setShown(false);
  };
  const field = (
    id: string,
    label: string,
    error: string | undefined,
    input: React.ReactNode,
  ) => (
    <div className="field">
      <label htmlFor={`${uid}-${id}`}>{label}</label>
      {input}
      {shown && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
  return (
    <form
      onSubmit={submit}
      onClickCapture={remembered}
      aria-label={`Set up ${preset.label}`}
      noValidate
    >
      <p className="hint">{preset.notes}</p>
      {field(
        'address',
        'Server address',
        errors.address,
        <input
          id={`${uid}-address`}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />,
      )}
      {field(
        'model',
        'Model name',
        errors.model,
        <input
          id={`${uid}-model`}
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />,
      )}
      {preset.needsKey ? (
        field(
          'key',
          'API key',
          errors.key,
          <input
            id={`${uid}-key`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />,
        )
      ) : (
        <p className="hint">This one needs no key.</p>
      )}
      {preset.keyUrl && preset.needsKey && (
        <p className="hint">Get a key at {preset.keyUrl}</p>
      )}
      {flow.message && (
        <p className="error" role="alert">
          {flow.message}
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          {flow.working === 'saving'
            ? 'Saving…'
            : flow.working === 'testing'
              ? 'Testing…'
              : 'Save and test'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={flow.back}>
          Back
        </button>
      </div>
    </form>
  );
}

/** The card shown in place of an empty chat until a provider works. */
export function Welcome({ flow }: { flow: Flow }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(flow.step);
  const card = useRef<HTMLElement>(null);
  // The pressed button is gone after a step: start the new one from the top.
  useEffect(() => {
    // A step can also arrive by itself, while the person is elsewhere.
    const here =
      document.activeElement === document.body ||
      card.current?.contains(document.activeElement);
    if (seen.current !== flow.step && here) heading.current?.focus();
    seen.current = flow.step;
  }, [flow.step]);
  return (
    <section className="welcome settings" aria-labelledby="welcome-heading" ref={card}>
      <h2 id="welcome-heading" ref={heading} tabIndex={-1}>
        Welcome to Karigar
      </h2>
      {flow.step === 'pick' && <Pick flow={flow} />}
      {flow.step === 'details' && flow.preset && (
        <DetailsForm flow={flow} preset={flow.preset} />
      )}
      {flow.step === 'ready' && (
        <>
          <p className="ok" role="status">
            {flow.message ?? 'Everything works.'}
          </p>
          <p>Try it on your own project:</p>
          <div className="row">
            <button type="button" onClick={flow.startSample}>
              {SAMPLE_TASK}
            </button>
          </div>
        </>
      )}
      <div className="row">
        <button type="button" className="link" onClick={flow.skip}>
          Skip for now
        </button>
      </div>
    </section>
  );
}
