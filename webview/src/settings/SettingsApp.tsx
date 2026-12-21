import { useRef, useState } from 'react';
import type { Bridge } from '../bridge';
import type { PresetView, SettingsToHost } from '../settingsProtocol';
import { useReturnFocus } from '../a11y/useReturnFocus';
import { BudgetForm } from './BudgetForm';
import { PluginsPanel } from './PluginsPanel';
import { ProviderForm } from './ProviderForm';
import { RolesTable } from './RolesTable';
import { SafetyForm } from './SafetyForm';
import { TransferPanel } from './TransferPanel';
import { useSettings } from './useSettings';

type Editing = { presetId: string; providerId?: string };

const SECTIONS = [
  ['saved', 'Your providers'],
  ['add', 'Add a provider'],
  ['roles', 'Which model does what'],
  ['plugins', 'Plug-ins (MCP)'],
  ['safety', 'Safety'],
  ['budget', 'Budget'],
  ['transfer', 'Export and import'],
] as const;

/** Free options first, so a beginner sees them before the paid ones. */
const byFree = (a: PresetView, b: PresetView) =>
  Number(Boolean(b.freeTier)) - Number(Boolean(a.freeTier));

export function SettingsApp({ bridge }: { bridge: Bridge<SettingsToHost> }) {
  const settings = useSettings(bridge);
  const { state, checks, lists, done, saving } = settings;
  const [editing, setEditing] = useState<Editing | undefined>(undefined);
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const [removeN, setRemoveN] = useState<number | undefined>(undefined);
  /** The button that opened the form: closing the form goes back to it. */
  const opener = useRef<HTMLElement | null>(null);
  /** The provider that was kept: its Remove button gets the cursor back. */
  const [kept, setKept] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const remembered = useReturnFocus();
  const edit = (next: Editing | undefined) => {
    settings.clearDone();
    if (next) opener.current = document.activeElement as HTMLElement | null;
    else if (opener.current?.isConnected) opener.current.focus();
    setEditing(next);
  };

  if (!state) {
    return (
      <div className="settings" role="main">
        <h1>Karigar settings</h1>
        <p role="status">Loading settings…</p>
      </div>
    );
  }

  const preset = state.presets.find((p) => p.id === editing?.presetId);
  const provider = state.providers.find((p) => p.id === editing?.providerId);
  const override =
    provider &&
    state.models.find(
      (m) => m.providerId === provider.id && m.model === provider.defaultModel,
    );

  return (
    <div className="settings" role="main">
      <h1>Karigar settings</h1>
      <nav aria-label="Settings sections">
        {SECTIONS.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            // The page scrolls by itself; the keyboard must come along.
            onClick={() => document.querySelector<HTMLElement>(`#${id} h2`)?.focus()}
          >
            {label}
          </a>
        ))}
      </nav>

      {state.problems.length > 0 && (
        <div role="alert" className="error">
          <p>Some saved settings were ignored:</p>
          <ul>
            {state.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <section id="saved" aria-labelledby="saved-heading">
        <h2 id="saved-heading" ref={heading} tabIndex={-1}>
          Your providers
        </h2>
        {state.providers.length === 0 ? (
          <p className="hint">No provider yet. Pick one from the list below to start.</p>
        ) : (
          <ul className="providers" onClickCapture={remembered}>
            {state.providers.map((p) => {
              const check = checks[p.id];
              return (
                <li key={p.id}>
                  <strong>{p.label}</strong> <span className="chip">{p.id}</span>
                  <div className="hint">
                    {p.baseUrl} · model {p.defaultModel || 'not set'} ·{' '}
                    {!p.needsKey
                      ? 'no key needed'
                      : p.hasKey
                        ? 'key saved'
                        : 'no key yet'}
                  </div>
                  {check?.status === 'done' && !editing && (
                    <p
                      className={check.ok ? 'ok' : 'error'}
                      role={check.ok ? 'status' : 'alert'}
                    >
                      {check.message}
                    </p>
                  )}
                  <div className="row">
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`Edit ${p.id}`}
                      onClick={() => edit({ presetId: p.presetId, providerId: p.id })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`Test ${p.id}`}
                      disabled={check?.status === 'running'}
                      onClick={() => settings.test(p.id)}
                    >
                      {check?.status === 'running' ? 'Testing…' : 'Test connection'}
                    </button>
                    {removing === p.id ? (
                      <>
                        <span role="alert">Remove {p.id} and its key?</span>
                        <button
                          type="button"
                          onClick={() => {
                            setRemoveN(settings.remove(p.id));
                            setRemoving(undefined);
                            if (editing?.providerId === p.id) edit(undefined);
                            heading.current?.focus();
                          }}
                        >
                          Yes, remove
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          autoFocus
                          onClick={() => {
                            setKept(p.id);
                            setRemoving(undefined);
                          }}
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Remove ${p.id}`}
                        autoFocus={kept === p.id}
                        onClick={() => {
                          setKept(undefined);
                          setRemoving(p.id);
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {done && !done.ok && done.n === removeN && !editing && (
          <p className="error" role="alert">
            {done.message ?? 'That did not work. Try again.'}
          </p>
        )}
      </section>

      {editing && preset && (
        <ProviderForm
          key={`${editing.presetId}:${editing.providerId ?? 'new'}`}
          preset={preset}
          provider={provider}
          override={override}
          check={provider ? checks[provider.id] : undefined}
          models={provider ? lists[provider.id] : undefined}
          saving={saving}
          done={done}
          save={settings.save}
          saveModel={settings.saveModel}
          test={settings.test}
          fetchModels={settings.fetchModels}
          onClose={() => edit(undefined)}
        />
      )}

      <section id="add" aria-labelledby="add-heading">
        <h2 id="add-heading" tabIndex={-1}>
          Add a provider
        </h2>
        <ul className="presets">
          {[...state.presets].sort(byFree).map((p) => (
            <li key={p.id} className={p.freeTier ? 'free' : undefined}>
              <button
                type="button"
                className="secondary"
                aria-label={`Add ${p.label}`}
                onClick={() => edit({ presetId: p.id })}
              >
                {p.label}
              </button>
              {p.freeTier && <span className="badge">Free option</span>}
              <span className="hint">{p.freeTier ?? p.notes}</span>
            </li>
          ))}
        </ul>
      </section>

      <section id="roles" aria-labelledby="roles-heading">
        <h2 id="roles-heading" tabIndex={-1}>
          Which model does what
        </h2>
        <RolesTable general={settings.general} done={done} onSave={settings.saveRole} />
      </section>

      <section id="plugins" aria-labelledby="plugins-heading">
        <h2 id="plugins-heading" tabIndex={-1}>
          Plug-ins (MCP)
        </h2>
        <PluginsPanel
          servers={settings.plugins}
          onAdd={() => settings.openPlugins('add')}
          onManage={() => settings.openPlugins('manage')}
        />
      </section>

      <section id="safety" aria-labelledby="safety-heading">
        <h2 id="safety-heading" tabIndex={-1}>
          Safety
        </h2>
        {settings.general ? (
          <SafetyForm
            safety={settings.general.safety}
            done={done}
            onSave={settings.saveSafety}
          />
        ) : (
          <p role="status">Loading safety settings…</p>
        )}
      </section>

      <section id="budget" aria-labelledby="budget-heading">
        <h2 id="budget-heading" tabIndex={-1}>
          Budget
        </h2>
        {settings.general ? (
          <BudgetForm
            budget={settings.general.budget}
            done={done}
            onSave={settings.saveBudget}
          />
        ) : (
          <p role="status">Loading budget limits…</p>
        )}
      </section>

      <section id="transfer" aria-labelledby="transfer-heading">
        <h2 id="transfer-heading" tabIndex={-1}>
          Export and import
        </h2>
        <TransferPanel
          exported={settings.exported}
          imported={settings.imported}
          onExport={settings.exportConfig}
          onImport={settings.importConfig}
        />
      </section>
    </div>
  );
}
