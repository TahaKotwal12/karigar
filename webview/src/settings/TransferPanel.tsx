import { useId, useState } from 'react';

export interface Imported {
  ok: boolean;
  applied: boolean;
  summary: string[];
  message?: string;
}

/** Copy your settings out, or paste some in. Keys are never included. */
export function TransferPanel({
  exported,
  imported,
  onExport,
  onImport,
}: {
  exported: string | undefined;
  imported: Imported | undefined;
  onExport: () => void;
  onImport: (text: string, apply: boolean) => void;
}) {
  const uid = useId();
  const [text, setText] = useState('');
  // The text that was last checked, so Apply only works on exactly that text.
  const [checked, setChecked] = useState<string | undefined>(undefined);
  const ready = imported?.ok === true && !imported.applied && checked === text;

  return (
    <div className="card">
      <p className="hint">
        An export holds your providers, models, roles, safety and budget. It never holds
        API keys.
      </p>
      <div className="row">
        <button type="button" className="secondary" onClick={onExport}>
          Export settings
        </button>
      </div>
      {exported !== undefined && (
        <div className="field">
          <label htmlFor={`${uid}-out`}>Copy this text and keep it</label>
          <textarea
            id={`${uid}-out`}
            rows={8}
            readOnly
            value={exported}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      )}

      <div className="field">
        <label htmlFor={`${uid}-in`}>Paste exported settings here</label>
        <textarea
          id={`${uid}-in`}
          rows={6}
          value={text}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setChecked(undefined);
          }}
        />
      </div>
      <div className="row">
        <button
          type="button"
          className="secondary"
          disabled={!text.trim()}
          onClick={() => {
            setChecked(text);
            onImport(text, false);
          }}
        >
          Check
        </button>
        <button type="button" disabled={!ready} onClick={() => onImport(text, true)}>
          Apply
        </button>
      </div>
      {imported && !imported.ok && (
        <p className="error" role="alert">
          {imported.message ??
            'That could not be imported. Check the pasted text and try again.'}
        </p>
      )}
      {imported?.ok && (
        <div role="status">
          <p className="ok">
            {imported.applied
              ? 'Imported.'
              : 'Looks fine. Nothing is changed until you press Apply:'}
          </p>
          <ul>
            {imported.summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
