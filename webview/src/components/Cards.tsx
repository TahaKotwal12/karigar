import type { Item } from '../protocol';

type Of<K extends Item['kind']> = Extract<Item, { kind: K }>;

// Words as well as marks, so nothing depends on colour or shape alone.
const STATUS = { running: '… running', done: '✓ done', failed: '✗ failed' } as const;
const WAITING = { running: 'Waiting for the result…', done: '(no output)' } as const;

export function ToolCard({ item }: { item: Of<'tool'> }) {
  const empty = item.status === 'running' ? WAITING.running : WAITING.done;
  return (
    <li className={`tool ${item.status}`}>
      <details>
        <summary>
          <span className="name">{item.name}</span>
          {item.target && <code className="target">{item.target}</code>}
          <span className="status">{STATUS[item.status]}</span>
        </summary>
        <pre tabIndex={0}>{item.result || empty}</pre>
      </details>
    </li>
  );
}

export function NoticeCard({ item }: { item: Of<'notice'> }) {
  const error = item.level === 'error';
  return (
    <li className={`notice ${item.level}`} role={error ? 'alert' : undefined}>
      <strong>{error ? 'Error: ' : 'Note: '}</strong>
      {item.text}
      {item.fix && <div className="fix">What to do: {item.fix}</div>}
    </li>
  );
}
