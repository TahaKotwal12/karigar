/**
 * Blacks out secrets before text is logged, saved or shown. It recognises shapes,
 * so it can miss a secret that looks like ordinary text: pass known values too.
 * It may hide too much; never apply it to file content that will be written back.
 * Every repeat is bounded or anchored so hostile text cannot make it crawl.
 */
import type { Redact } from '../errors';

const HIDDEN = '[redacted]';

/** Whole matches that are secrets by their shape. */
const SHAPES: RegExp[] = [
  // Private keys; a cut-off one is hidden to the end.
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY( BLOCK)?-----[\s\S]*?(-----END [A-Z ]{0,40}PRIVATE KEY( BLOCK)?-----|$)/g,
  // OpenAI, Anthropic and OpenRouter all start with "sk-".
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\b(AQ|ya29)\.[0-9A-Za-z_-]{20,}/g,
  /\b(gsk_|xai-|csk-|fw_|hf_|npm_|glpat-|nvapi-|pplx-|r8_|tgp_v1_)[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g,
  // JSON Web Tokens.
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,4096}\.[A-Za-z0-9_-]{4,8192}\.[A-Za-z0-9_-]{0,4096}/g,
];

/** The first group is kept, what follows it is hidden. */
const LABELLED: RegExp[] = [
  /(\b(?:proxy-)?authorization["']?[ \t]{0,5}[:=][ \t]{0,5}["']?(?:(?:bearer|basic|token)[ \t]{1,5})?)(?!(?:bearer|basic|token)\b)[^\s"',;]{6,}/gi,
  /(\bBearer[ \t]{1,5})[A-Za-z0-9._~+/=-]{12,}/g,
  /(\b(?:x-api-key|x-goog-api-key|api-key)["']?[ \t]{0,5}:[ \t]{0,5}["']?)[^\s"',;]{6,}/gi,
  /(\b(?:set-)?cookie:[ \t]{0,5})[^\r\n]{6,}/gi,
  /([?&]key=)[^&\s"']{8,}/gi,
  /(--(?:password|token|secret|api-key)[ =])[^\s"']{4,}/gi,
  // user:password@ or a bare token@ inside an address.
  /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{0,100}:)[^\s/@]{1,200}(?=@)/gi,
  /(:\/\/)[^\s/:@]{16,200}(?=@)/g,
];

const NAME =
  '(?:password|passwd|(?<=_)pass|pwd|secret|token|api[_-]?key|access[_-]?key|account[_-]?key|private[_-]?key)' +
  '(?:[_-]?(?:access[_-]?)?(?:key|value|id)(?:[_-]?base)?)?';
const LABEL = `(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{0,40}?${NAME}`;

/** `name=value` written as in a settings file: everything up to a space goes. */
const ASSIGNED = new RegExp(`(${LABEL}=)([^\\s"']{6,})`, 'gi');
/** `name: value`, `name = "value"`, JSON (also escaped), `:=` and `=>`. */
const PAIR = new RegExp(
  `(${LABEL}(?:\\\\?["'])?[ \\t]{0,5}(?::=|=>|[:=])[ \\t]{0,5})` +
    `(\\\\"[^"\\\\\\n]{4,10000}\\\\"|"[^"\\n]{4,10000}"|'[^'\\n]{4,10000}'|` +
    `[^\\s"',;&()<>{}\\[\\]\\\\]{6,10000}(?![(\\[\\w]))`,
  'gi',
);

/** Code, not values: types, calls and references to variables. */
const CODE =
  /^(string|number|boolean|undefined|\[redacted\]?|(process\.env|import\.meta|this|config|options)\.[\w.]+|[A-Za-z_][\w.]*\(\)?;?)$/;
/** "CancellationToken": a type name, when it follows "name:". */
const TYPE_NAME = /^([A-Z][a-z]+){2,}$/;

function hideValue(match: string, label: string, value: string): string {
  const name = label.replace(/[^A-Za-z]+$/, '').toLowerCase();
  const isPath = name.endsWith('pwd') && value.startsWith('/');
  // "maxTokens: 4096000" counts things; "PASSWORD=12345678" is a secret.
  const isCount = /token/.test(name) && /^\d+$/.test(value);
  const isSame = value.toLowerCase() === name;
  const isType =
    TYPE_NAME.test(value) && /[\w-]\s*:\s*$/.test(label) && !/pass|pwd/.test(name);
  const keep = CODE.test(value) || isType || isPath || isCount || isSame;
  return keep ? match : `${label}${HIDDEN}`;
}

export const redact: Redact = (text) => {
  let out = SHAPES.reduce((result, shape) => result.replace(shape, HIDDEN), text);
  out = LABELLED.reduce((result, rule) => result.replace(rule, `$1${HIDDEN}`), out);
  return out.replace(ASSIGNED, hideValue).replace(PAIR, hideValue);
};

/** Also hides exact values the caller knows are secret, such as the saved key. */
export function createRedactor(secrets: readonly string[]): Redact {
  // Very short values are ordinary words; hiding them would garble everything.
  const known = secrets.filter((secret) => secret.length >= 6);
  return (text) =>
    redact(known.reduce((result, s) => result.replaceAll(s, HIDDEN), text));
}
