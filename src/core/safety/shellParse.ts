/**
 * Splits a command line roughly as a shell would, for judging it (never for
 * running it). Covers sh, and enough of cmd and PowerShell.
 */
export interface Part {
  words: string[];
  /** The operator before this part: '', '|', '&&', ';', '&', newline... */
  joinedBy: string;
  /** Targets of > and >>. */
  writes: string[];
}

export interface Parsed {
  parts: Part[];
  /** Commands inside $( ), backticks or <( ), which also run. */
  nested: string[];
  unterminated: boolean;
}

const OPERATOR = /^(\|\||&&|\|&|;;|[;|&\n(){}])/;

/** The text inside a "(" that starts at `from`, honouring nesting. */
function balanced(source: string, from: number): number {
  let depth = 1;
  for (let i = from; i < source.length; i++) {
    if (source[i] === '(') depth++;
    if (source[i] === ')' && --depth === 0) return i;
  }
  return source.length;
}

export function parseCommand(command: string): Parsed {
  const parts: Part[] = [];
  const nested: string[] = [];
  let part: Part = { words: [], joinedBy: '', writes: [] };
  let word: string | undefined;
  let redirect = false;
  let quote = '';

  const endWord = () => {
    if (word === undefined) return;
    (redirect ? part.writes : part.words).push(word);
    word = undefined;
    redirect = false;
  };
  const endPart = (joinedBy: string) => {
    endWord();
    const empty = !part.words.length && !part.writes.length;
    // A pipe still holds across "| (sh)" and a line break.
    if (empty && /^\|&?$/.test(part.joinedBy) && /^[\n({]$/.test(joinedBy)) return;
    if (!empty) parts.push(part);
    part = { words: [], joinedBy, writes: [] };
  };
  const add = (text: string) => (word = (word ?? '') + text);

  for (let i = 0; i < command.length; i++) {
    const char = command[i] ?? '';
    const next = command[i + 1] ?? '';
    if (quote === "'") {
      if (char === "'") quote = '';
      else add(char);
    } else if (/^(\$\(|<\(|>\()/.test(char + next)) {
      const end = balanced(command, i + 2);
      nested.push(command.slice(i + 2, end));
      add('$()');
      i = end;
    } else if (char === '`') {
      const end = command.indexOf('`', i + 1);
      nested.push(command.slice(i + 1, end < 0 ? command.length : end));
      add('$()');
      i = end < 0 ? command.length : end;
    } else if (char === '"') {
      quote = quote ? '' : '"';
      add('');
    } else if (quote) {
      add(char);
    } else if (char === "'") {
      quote = "'";
      add('');
    } else if (char === ' ' || char === '\t' || char === '\r') {
      endWord();
    } else if (char === '#' && word === undefined) {
      const end = command.indexOf('\n', i);
      i = end < 0 ? command.length : end - 1;
    } else if (char === '>' || char === '<') {
      // The "2" in "2>file" is a stream number, not a word.
      if (/^\d+$/.test(word ?? '')) word = undefined;
      endWord();
      if (next === '>') i++;
      // "2>&1" copies a stream; ">& file" writes a file.
      const copy = /^&[\d-]/.exec(command.slice(i + 1, i + 3));
      if (copy) i += 2;
      else {
        if (command[i + 1] === '&') i++;
        redirect = char === '>';
      }
    } else {
      const operator = OPERATOR.exec(command.slice(i, i + 2))?.[0];
      // "{}" is the placeholder of find and xargs, not a block.
      if (char === '{' && next === '}') {
        add('{}');
        i++;
      } else if (operator) {
        endPart(operator);
        i += operator.length - 1;
      } else add(char);
    }
  }
  endPart('');
  return { parts, nested, unterminated: quote !== '' };
}
