/** The little XML work Office files need: walking tags, and escaping text. */

export interface Tag {
  /** With its prefix, for example "w:t". */
  name: string;
  attributes: string;
  closing: boolean;
  /** `<a/>` */
  empty: boolean;
  /** The words that follow this tag. */
  after: string;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (!code.startsWith('#')) return NAMED[code] ?? all;
    const hex = code[1]?.toLowerCase() === 'x';
    const point = parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });

export function* tags(xml: string): Generator<Tag> {
  for (const [, close, name = '', attributes = '', after = ''] of xml.matchAll(
    /<(\/?)([\w:.-]+)((?:\s[^<>]*?)?\/?)>([^<]*)/g,
  )) {
    yield {
      name,
      attributes,
      closing: close === '/',
      empty: attributes.endsWith('/'),
      after: decode(after),
    };
  }
}

export function attribute(tag: Tag, name: string): string | undefined {
  const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag.attributes)?.[1];
  return found === undefined ? undefined : decode(found);
}

/** Also drops characters XML cannot hold, which would make the file unopenable. */
export const escape = (text: string) =>
  text
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff￾￿]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
