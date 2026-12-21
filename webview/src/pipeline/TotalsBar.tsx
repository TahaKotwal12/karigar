import { elapsedMs, type PipelineView } from '../state/pipelineView';
import { duration } from './TaskStepper';

/** Live totals for the run: tokens, money and time. */
export function TotalsBar({ view, now }: { view: PipelineView; now: number }) {
  const { totals } = view;
  const money = `${totals.costKnown ? '' : 'at least '}$${totals.costUsd.toFixed(4)}`;
  return (
    <div className="totals" role="group" aria-label="Totals for this run">
      <span className="chip">{totals.tokens.toLocaleString('en-US')} tokens</span>
      <span className="chip">
        {money}
        {totals.estimated ? ' (estimated)' : ''}
      </span>
      <span className="chip">{duration(elapsedMs(view, now))} elapsed</span>
    </div>
  );
}
