/**
 * Looks at a request and says whether the Pipeline would suit it. It is a hint
 * from plain word rules, never a decision: the person always chooses the mode.
 */
export interface Recommendation {
  suggest: boolean;
  /** Plain words for the person; empty when there is no suggestion. */
  reason: string;
}

const NONE: Recommendation = { suggest: false, reason: '' };

/** A request this long is read only up to here; the rules need no more. */
const MAX_READ = 4000;

const QUESTION =
  /^(what|why|how|where|when|who|which|explain|describe|show|tell|is|are|does|do|can|could)\b/i;
/** "Can you please", "please": a polite way to ask for work, not a question. */
const POLITE = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?/i;
const SMALL = /\b(typo|one[- ]line|rename|comment|format|whitespace|indent)/i;
const FEATURE =
  /\b(add|implement|build|create|develop|support|write)\b[^.\n]{0,60}\b(feature|endpoint|page|screen|api|module|service|command|component|flow|login|system|form|route)\b/i;
const MANY_FILES =
  /\b(across|several|multiple|many|every|all)\b[^.\n]{0,30}\b(files?|modules?|components?|layers?|services?|pages?)\b|\brefactor|\bmigrate|\brewrite/i;
const BUG =
  /\b(fix|repair|debug|resolve)\b[^.\n]{0,60}\b(bug|failing|broken|crash|error|regression|wrong)/i;
const TESTS = /\b(tests?|tdd|coverage|spec)\b/i;
const FAILING_TESTS =
  /\bfail(ing|s)?\b[^.\n]{0,20}\btests?\b|\btests?\b[^.\n]{0,20}\bfail/i;

export function recommendMode(request: string): Recommendation {
  const text = request.slice(0, MAX_READ).trim().replace(POLITE, '');
  const words = text.split(/\s+/).length;
  if (words < 4 || QUESTION.test(text)) return NONE;
  // A small-edit word only settles short requests; a long one has more going on.
  if (words < 12 && SMALL.test(text)) return NONE;

  const seen: string[] = [];
  if (FEATURE.test(text)) seen.push('a new feature');
  if (MANY_FILES.test(text)) seen.push('changes in several places');
  if (BUG.test(text)) seen.push('a bug fix');
  if (TESTS.test(text) || FAILING_TESTS.test(text)) seen.push('tests');
  if (seen.length < 2) return NONE;

  return {
    suggest: true,
    reason: `This looks like a bigger job (${seen.join(' and ')}). The Pipeline plans it, writes tests first, checks the result itself and shows proof.`,
  };
}
