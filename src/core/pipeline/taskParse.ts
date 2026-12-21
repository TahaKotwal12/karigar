/** Reads the lines the role prompts ask for at the end of a role's summary. */

export type Verdict = 'APPROVE' | 'CHANGES_NEEDED';

export interface ReviewerAnswer {
  verdict: Verdict;
  /** Everything after the verdict line: the numbered list of problems. */
  notes: string;
}

/**
 * The first non-empty line must be `VERDICT: APPROVE` or `VERDICT: CHANGES_NEEDED`
 * (docs/PIPELINE.md, reference reviewer prompt). Anything else is not an answer.
 */
export function parseVerdict(summary: string): ReviewerAnswer | undefined {
  const lines = summary.replace(/\r\n/g, '\n').split('\n');
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first < 0) return undefined;
  const match = /^\s*VERDICT:\s*(APPROVE|CHANGES_NEEDED)\s*$/i.exec(lines[first] ?? '');
  if (!match) return undefined;
  const verdict = (match[1] ?? '').toUpperCase() as Verdict;
  return {
    verdict,
    notes: lines
      .slice(first + 1)
      .join('\n')
      .trim(),
  };
}

/** The file paths after `TESTS_WRITTEN:`; undefined when the line is missing or empty. */
export function parseTestsWritten(summary: string): string[] | undefined {
  const match = /^[ \t]*TESTS_WRITTEN:[ \t]*(.*)$/im.exec(summary);
  if (!match) return undefined;
  const paths = (match[1] ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !/^(none|n\/a|-)$/i.test(part));
  return paths.length > 0 ? paths : undefined;
}
