import { ApprovalCard, type Answer } from '../components/ApprovalCard';
import { ToolCard } from '../components/Cards';
import { Markdown } from '../components/Markdown';
import { itemSchema } from '../protocol';
import { laneMs, type Lane, type LaneItem } from '../state/pipelineView';
import { duration } from './TaskStepper';

interface Actions {
  onDecide(id: string, answer: Answer): void;
  onViewDiff(id: string): void;
}

export function Entry({ item, ...actions }: { item: LaneItem } & Actions) {
  switch (item.kind) {
    case 'message':
      return (
        <li className={`message ${item.role}`}>
          <span className="who">{item.role === 'user' ? 'Instruction' : 'Karigar'}</span>
          {item.role === 'user' ? (
            <div className="text typed">{item.text}</div>
          ) : (
            <Markdown text={item.text} />
          )}
        </li>
      );
    case 'tool':
      return (
        <ToolCard
          item={{
            kind: 'tool',
            id: item.id,
            name: item.name,
            status: item.status,
            ...(item.target && { target: item.target }),
            ...(item.result !== undefined && { result: item.result }),
          }}
        />
      );
    case 'approval': {
      // The run's card also names the tool call; the chat's card shape does not.
      const fields: Record<string, unknown> = { ...item.card };
      delete fields.toolUseId;
      const card = itemSchema.safeParse({
        ...fields,
        kind: 'approval',
        id: item.id,
        status: item.status,
      }).data;
      return card && card.kind === 'approval' ? (
        <ApprovalCard item={card} {...actions} />
      ) : (
        <li className="tool">
          {item.title} ({item.status})
        </li>
      );
    }
    case 'verify':
      return (
        <li className={`tool ${item.status === 'failed' ? 'failed' : item.status}`}>
          <details open={item.status === 'failed'}>
            <summary>
              <span className="name">
                {item.baseline ? 'Test run before' : 'Test run'}
              </span>
              <code className="target">{item.command}</code>
              <span className="status">
                {item.status === 'running'
                  ? '… running'
                  : item.status === 'passed'
                    ? '✓ passed'
                    : `✗ failed${item.exitCode == null ? '' : ` (exit ${item.exitCode})`}`}
              </span>
            </summary>
            {item.baseline && item.status === 'failed' && (
              <p>
                Failing here is expected: the new tests exist and the code does not yet.
              </p>
            )}
            <pre tabIndex={0}>{item.outputTail || '(no output)'}</pre>
          </details>
        </li>
      );
    case 'retry':
      return (
        <li className="notice warning" role="status">
          Attempt {item.attempt}: {item.reason}
        </li>
      );
  }
}

/** What one role said and did: its messages and tool cards, in order. */
export function LaneDetail({
  title,
  lane,
  now,
  ...actions
}: { title: string; lane: Lane; now: number } & Actions) {
  // A waiting approval is already shown at the top: one card, one set of buttons.
  const items = lane.items.filter(
    (i) => !(i.kind === 'approval' && i.status === 'pending'),
  );
  return (
    <section className="lane-detail" aria-label={`${title} activity`}>
      <h3>{title}</h3>
      {lane.runs > 0 && (
        <p className="meta">
          Ran {lane.runs}× · {duration(laneMs(lane, now))}
          {lane.tokens > 0 && ` · ${lane.tokens.toLocaleString('en-US')} tokens`}
        </p>
      )}
      {items.length === 0 ? (
        <p>
          {lane.status === 'running'
            ? 'Waiting for its first words…'
            : 'Nothing to show yet.'}
        </p>
      ) : (
        <ul className="items">
          {items.map((item) => (
            <Entry key={item.id} item={item} {...actions} />
          ))}
        </ul>
      )}
    </section>
  );
}
