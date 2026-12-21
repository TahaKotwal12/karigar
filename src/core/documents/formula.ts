/**
 * Whether a cell's text is a formula Excel will accept. Anything doubtful is
 * written as words: one broken formula makes Excel call the whole file damaged.
 */
const TOKEN =
  /\s*("(?:[^"]|"")*"|'(?:[^'[\]:\\/?*|]|'')+'!|[A-Za-z_][\w.]*!|[A-Za-z][A-Za-z0-9.]*\(|\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\d+(?:\.\d+)?|TRUE|FALSE|<=|>=|<>|[-+*/^&=<>(),%])/y;

/** Functions that fetch from, or run, something outside the file. */
const OUTSIDE =
  /^(WEBSERVICE|HYPERLINK|FILTERXML|IMPORT\w*|RTD|CALL|REGISTER\w*|EXEC|IMAGE)\($/i;
/** The only functions that may be called with nothing inside. */
const EMPTY_CALL = /^(TODAY|NOW|PI|RAND|TRUE|FALSE|ROW|COLUMN)\($/i;
/** Excel's limit for words written inside a formula. */
const MAX_STRING = 257;
const REFERENCE = /^\$?[A-Z]{1,3}(\$?\d|:)/;
const BINARY = new Set(['+', '-', '*', '/', '^', '&', '=', '<', '>', '<=', '>=', '<>']);

function tokens(text: string): string[] | undefined {
  const found: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const token = TOKEN.exec(text)?.[1];
    if (!token) return undefined;
    found.push(token);
  }
  return found;
}

export function isFormula(text: string): boolean {
  const list = tokens(text.trimEnd());
  if (!list?.length || list.some((token) => OUTSIDE.test(token))) return false;
  let at = 0;
  let depth = 0;
  const value = (): boolean => {
    while (list[at] === '+' || list[at] === '-') at++;
    let token = list[at++];
    if (token === undefined) return false;
    if (token.startsWith('"') && token.length > MAX_STRING) return false;
    if (token.endsWith('!')) {
      // After a sheet name only a cell or column may follow.
      token = list[at++];
      if (!REFERENCE.test(token ?? '')) return false;
    }
    if (token === undefined || token === ')' || token === ',' || token === '%') {
      return false;
    }
    if (token.endsWith('(')) {
      if (++depth > 30) return false;
      if (list[at] !== ')') {
        do {
          if (!expression()) return false;
        } while (token !== '(' && list[at] === ',' && ++at);
      } else if (!EMPTY_CALL.test(token)) return false;
      depth--;
      if (list[at++] !== ')') return false;
    } else if (BINARY.has(token)) return false;
    while (list[at] === '%') at++;
    return true;
  };
  const expression = (): boolean => {
    if (!value()) return false;
    while (BINARY.has(list[at] ?? '')) {
      at++;
      if (!value()) return false;
    }
    return true;
  };
  return expression() && at === list.length;
}
