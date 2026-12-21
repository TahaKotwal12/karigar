/** Adds up tokens and money, for the screen and for the budget. */
import type { BudgetSettings } from '../config';
import type { MeterSnapshot, ModelCaps, Totals, Usage } from '../types';

export type Budget = Pick<BudgetSettings, 'maxTokensPerRun' | 'maxCostUsdPerRun'>;

export type { Totals };

type Prices = Pick<ModelCaps, 'inputPricePerM' | 'outputPricePerM'>;

const empty = (): Totals => ({ in: 0, out: 0, estimated: false, costUsd: 0 });

/** Dollars, or undefined when the price is not known. */
function priceOf(usage: Usage, prices: Prices): number | undefined {
  const { inputPricePerM, outputPricePerM } = prices;
  if (inputPricePerM === undefined || outputPricePerM === undefined) return undefined;
  // Cached input is counted at full price: better to stop early than late.
  return (usage.in * inputPricePerM + usage.out * outputPricePerM) / 1_000_000;
}

function add(total: Totals, usage: Usage, cost: number | undefined): Totals {
  return {
    in: total.in + usage.in,
    out: total.out + usage.out,
    estimated: total.estimated || usage.estimated === true,
    costUsd:
      cost === undefined || total.costUsd === undefined
        ? undefined
        : total.costUsd + cost,
  };
}

export class UsageMeter {
  /** Everything this session has used. */
  total = empty();
  private current = empty();
  /** The priced part of this run: at least this much was spent. */
  private spentUsd = 0;

  snapshot(): MeterSnapshot {
    return { total: this.total, run: this.current, spentUsd: this.spentUsd };
  }

  restore({ total, run, spentUsd }: MeterSnapshot): void {
    // JSON drops an unknown cost, which is what "unknown" should stay.
    this.total = { ...total };
    this.current = { ...run };
    this.spentUsd = spentUsd;
  }

  startRun(): void {
    this.current = empty();
    this.spentUsd = 0;
  }

  add(usage: Usage, prices: Prices): void {
    const cost = priceOf(usage, prices);
    this.spentUsd += cost ?? 0;
    this.total = add(this.total, usage, cost);
    this.current = add(this.current, usage, cost);
  }

  /** Why no further request may be sent, or undefined. */
  overBudget({ maxTokensPerRun, maxCostUsdPerRun }: Budget): string | undefined {
    const { in: sent, out } = this.current;
    if (maxTokensPerRun > 0 && sent + out >= maxTokensPerRun) {
      return `the limit of ${maxTokensPerRun} tokens was reached`;
    }
    if (maxCostUsdPerRun > 0 && this.spentUsd >= maxCostUsdPerRun) {
      return `the limit of $${maxCostUsdPerRun} was reached`;
    }
    return undefined;
  }
}
