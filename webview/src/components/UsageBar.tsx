import type { Status } from '../protocol';

/** From here on, old messages are soon summarised to make room. */
const NEARLY_FULL = 0.7;

const short = (n: number) => (n < 1000 ? `${n}` : `${Math.round(n / 1000)}k`);

function money(usage: NonNullable<Status['usage']>): string {
  const cost =
    usage.costUsd === undefined ? 'price unknown' : `$${usage.costUsd.toFixed(4)}`;
  return `${cost}${usage.estimated ? ' (estimated)' : ''}`;
}

function Context({ used, limit, assumed }: NonNullable<Status['context']>) {
  if (!limit) return <span>Context: {short(used)} tokens</span>;
  const share = used / limit;
  const full = share >= NEARLY_FULL;
  return (
    <span className={full ? 'context full' : 'context'}>
      <progress aria-label="Context window used" value={used} max={limit} />
      <span>
        Context {short(used)} of {short(limit)} ({Math.round(share * 100)}%)
        {full && ', nearly full'}
        {assumed && ' (size assumed)'}
      </span>
    </span>
  );
}

/** Always at the top: how full the memory is, and what this chat has used. */
export function UsageBar({ status }: { status: Status }) {
  const { usage, context } = status;
  return (
    <div className="usage-bar">
      {context && <Context {...context} />}
      <span title="Used in this chat">
        <span className="sr-only">Used in this chat: </span>
        {usage
          ? `${usage.tokens.toLocaleString('en-US')} tokens · ${money(usage)}`
          : '0 tokens'}
      </span>
    </div>
  );
}
