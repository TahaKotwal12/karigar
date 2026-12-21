/** When a search fails, shows the model the lines it probably meant. */

const MAX_SHOWN = 10;
const MAX_LINES = 20_000;
const ADVICE =
  'Copy the lines exactly as read_file shows them, without the line numbers.';

const pairs = (line: string) => {
  const text = line.trim().slice(0, 200);
  return new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)));
};

/** 0 for nothing in common, 1 for the same pairs of letters. */
function similarity(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const pair of a) if (b.has(pair)) shared++;
  return (2 * shared) / (a.size + b.size || 1);
}

export function closestLines(text: string, search: string): string {
  const wanted = search.split('\n');
  const first = Math.max(
    0,
    wanted.findIndex((line) => line.trim()),
  );
  const key = pairs(wanted[first] ?? '');
  const lines = text.split('\n');
  let best = 0.4;
  let found = -1;
  lines.slice(0, MAX_LINES).forEach((line, i) => {
    const score = similarity(key, pairs(line));
    if (score > best) {
      best = score;
      found = i;
    }
  });
  if (found < 0) return `Use read_file to see what the file contains now. ${ADVICE}`;

  const from = Math.max(0, found - first);
  const shown = lines
    .slice(from, from + Math.min(wanted.length, MAX_SHOWN))
    .map((line, i) => `${from + i + 1} | ${line.slice(0, 200)}`);
  return `The closest lines are:\n${shown.join('\n')}\n${ADVICE} Use read_file if unsure.`;
}
