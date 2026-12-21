import { useEffect, useId, useRef, useState } from 'react';
import type { ModelView, PresetView, ProviderView } from '../settingsProtocol';
import { checkAddress, checkContext, checkKey, checkModel } from './validate';
import type { Check, Done, ModelList } from './useSettings';
import { useReturnFocus } from '../a11y/useReturnFocus';

export interface FormActions {
  saving: boolean;
  done: Done | undefined;
  save: (input: {
    id?: string;
    presetId: string;
    baseUrl: string;
    defaultModel: string;
    key?: string;
    removeKey?: boolean;
  }) => number;
  saveModel: (input: {
    providerId: string;
    model: string;
    toolStrategy: 'auto' | 'native' | 'xml';
    contextWindow?: number;
  }) => number;
  test: (id: string, allowInsecure?: boolean) => void;
  fetchModels: (id: string) => void;
}

export interface FormProps extends FormActions {
  preset: PresetView;
  /** Set when editing a saved provider. */
  provider?: ProviderView;
  override?: ModelView;
  check?: Check;
  models?: ModelList;
  onClose: () => void;
}

function Field({
  label,
  error,
  hint,
  children,
  id,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
      {error && (
        <p className="error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function ProviderForm(props: FormProps) {
  const { preset, provider, override, check, models } = props;
  const uid = useId();
  const remembered = useReturnFocus();
  // The form opens far below the button that asked for it.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const [address, setAddress] = useState(provider?.baseUrl ?? preset.baseUrl);
  const [model, setModel] = useState(
    provider?.defaultModel ?? preset.defaultModels[0] ?? '',
  );
  const [key, setKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const [context, setContext] = useState(String(override?.contextWindow ?? ''));
  const [tools, setTools] = useState<'auto' | 'native' | 'xml'>(
    override?.toolStrategy ?? 'auto',
  );
  const [shown, setShown] = useState(false);
  const [waiting, setWaiting] = useState<number | undefined>(undefined);
  // The saves this form made, so an old failure from elsewhere is not shown here.
  const sent = useRef(new Set<number>());
  const [modelWaiting, setModelWaiting] = useState<number | undefined>(undefined);
  const modelSaved =
    modelWaiting !== undefined && props.done?.n === modelWaiting && props.done.ok;

  const errors = {
    address: checkAddress(address),
    model: checkModel(model),
    key: checkKey(key),
    context: checkContext(context),
  };
  const show = (error: string | undefined) => (shown ? error : undefined);

  // The key is wiped from the form as soon as the save worked, and never put back.
  useEffect(() => {
    if (waiting !== undefined && props.done?.n === waiting) {
      setWaiting(undefined);
      if (props.done.ok) {
        setKey('');
        setRemoveKey(false);
        if (!provider) props.onClose();
      }
    }
  }, [props, waiting, provider]);

  const remember = (n: number): number => {
    sent.current.add(n);
    return n;
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setShown(true);
    if (errors.address || errors.model || errors.key) return;
    const trimmed = key.trim();
    setWaiting(
      remember(
        props.save({
          ...(provider && { id: provider.id }),
          presetId: preset.id,
          baseUrl: address.trim(),
          defaultModel: model.trim(),
          ...(trimmed && { key: trimmed }),
          ...(removeKey && !trimmed && { removeKey: true }),
        }),
      ),
    );
  };

  const saveModelSettings = () => {
    setShown(true);
    if (!provider || errors.context || !provider.defaultModel) return;
    setModelWaiting(
      remember(
        props.saveModel({
          providerId: provider.id,
          model: provider.defaultModel,
          toolStrategy: tools,
          ...(context.trim() && { contextWindow: Number(context) }),
        }),
      ),
    );
  };

  const listId = `${uid}-models`;
  return (
    <form
      className="card"
      onSubmit={submit}
      onClickCapture={remembered}
      aria-label={`${provider ? 'Edit' : 'Add'} ${preset.label}`}
      noValidate
    >
      <h2 ref={title} tabIndex={-1}>
        {provider ? 'Edit' : 'Add'} {preset.label}
      </h2>
      <p className="hint">{preset.notes}</p>
      {preset.keyUrl && <p className="hint">Get a key at {preset.keyUrl}</p>}

      <Field id={`${uid}-address`} label="Server address" error={show(errors.address)}>
        <input
          id={`${uid}-address`}
          value={address}
          aria-invalid={Boolean(show(errors.address))}
          aria-describedby={show(errors.address) ? `${uid}-address-error` : undefined}
          onChange={(e) => setAddress(e.target.value)}
        />
      </Field>

      <Field
        id={`${uid}-model`}
        label="Model name"
        error={show(errors.model)}
        hint="Pick from the list, or type the name yourself."
      >
        <input
          id={`${uid}-model`}
          list={listId}
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
        <datalist id={listId}>
          {[
            ...new Set([
              ...(models?.status === 'done' ? models.models : []),
              ...preset.defaultModels,
            ]),
          ].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {provider && (
          <button
            type="button"
            className="secondary"
            disabled={models?.status === 'running'}
            onClick={() => props.fetchModels(provider.id)}
          >
            {models?.status === 'running' ? 'Reading the list…' : 'Get model list'}
          </button>
        )}
        {models?.status === 'done' && !models.ok && (
          <p className="error" role="alert">
            {models.message ?? 'The model list could not be read. Type the name instead.'}
          </p>
        )}
        {models?.status === 'done' && models.ok && (
          <p className="hint" role="status">
            {models.models.length} models found. Pick one in the box above.
          </p>
        )}
      </Field>

      {preset.needsKey ? (
        <Field
          id={`${uid}-key`}
          label="API key"
          error={show(errors.key)}
          hint={
            provider?.hasKey
              ? 'A key is saved. Leave this empty to keep it. It is never shown again.'
              : 'Stored in your computer’s secure storage. It is never shown again.'
          }
        >
          <input
            id={`${uid}-key`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={provider?.hasKey ? '•••••••• (saved)' : ''}
            onChange={(e) => setKey(e.target.value)}
          />
          {provider?.hasKey && (
            <label className="inline">
              <input
                type="checkbox"
                checked={removeKey}
                onChange={(e) => setRemoveKey(e.target.checked)}
              />
              Remove the saved key
            </label>
          )}
        </Field>
      ) : (
        <p className="hint">This one needs no key.</p>
      )}

      {props.done && !props.done.ok && sent.current.has(props.done.n) && (
        <p className="error" role="alert">
          {props.done.message ?? 'That could not be saved. Try again.'}
        </p>
      )}

      <div className="row">
        <button type="submit" disabled={props.saving}>
          {props.saving ? 'Saving…' : 'Save'}
        </button>
        {provider && (
          <button
            type="button"
            className="secondary"
            disabled={check?.status === 'running'}
            onClick={() => props.test(provider.id)}
          >
            {check?.status === 'running' ? 'Testing…' : 'Test connection'}
          </button>
        )}
        <button type="button" className="secondary" onClick={props.onClose}>
          Close
        </button>
      </div>

      {provider && (
        <p className="hint">Test connection checks what is saved, not unsaved changes.</p>
      )}

      {provider && check?.status === 'done' && (
        <p className={check.ok ? 'ok' : 'error'} role={check.ok ? 'status' : 'alert'}>
          {check.message}
          {check.needsConsent && (
            <>
              {' '}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  // This button goes while the test runs.
                  title.current?.focus();
                  props.test(provider.id, true);
                }}
              >
                Test anyway
              </button>
            </>
          )}
        </p>
      )}

      {provider && (
        <fieldset>
          <legend>Abilities of {provider.defaultModel || 'the saved model'}</legend>
          <p className="hint">
            Only change these if you know the model&rsquo;s real limits.
          </p>
          <Field
            id={`${uid}-context`}
            label="Context window (tokens)"
            error={show(errors.context)}
          >
            <input
              id={`${uid}-context`}
              inputMode="numeric"
              value={context}
              placeholder="default"
              onChange={(e) => setContext(e.target.value)}
            />
          </Field>
          <Field
            id={`${uid}-tools`}
            label="How it uses tools"
            hint="Auto picks for you. Native uses the provider's tool calls. XML asks the model to write them as text."
          >
            <select
              id={`${uid}-tools`}
              value={tools}
              onChange={(e) => setTools(e.target.value as 'auto' | 'native' | 'xml')}
            >
              <option value="auto">Auto</option>
              <option value="native">Native</option>
              <option value="xml">XML (text)</option>
            </select>
          </Field>
          {modelSaved && (
            <p className="ok" role="status">
              Saved.
            </p>
          )}
          <p className="hint">
            These apply to the saved model above. Save the provider first to change
            another one.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={props.saving || !provider.defaultModel}
            onClick={saveModelSettings}
          >
            Save model settings
          </button>
        </fieldset>
      )}
    </form>
  );
}
