import { describe, expect, it } from 'vitest';
import type { ToolCallProblem } from '../../../src/core/errors';
import { toToolDefinitions } from '../../../src/core/tools/schema';
import { XmlCallParser } from '../../../src/core/toolcalls/xmlParser';
import { TOOLS } from './tools';

const definitions = toToolDefinitions(TOOLS);

function parse(chunks: string[]) {
  const parser = new XmlCallParser(definitions);
  const text = chunks.map((c) => parser.push(c)).join('');
  const end = parser.end();
  return {
    text: text + end.text,
    call: end.call && { name: end.call.name, input: end.call.input },
    error: end.error?.code,
  };
}

type Result = ReturnType<typeof parse>;
const runs = (name: string, input: object, text = ''): Result => ({
  text,
  call: { name, input },
  error: undefined,
});
const prose = (text: string): Result => ({ text, call: undefined, error: undefined });
const fails = (error: ToolCallProblem, text = ''): Result => ({
  text,
  call: undefined,
  error,
});

const call = '<read_file><path>a.ts</path></read_file>';
const read = (text = '') => runs('read_file', { path: 'a.ts' }, text);
const wf = '<write_file><path>a</path><content>';
const write = (content: string) => runs('write_file', { path: 'a', content });

const CASES: [string, string, Result][] = [
  ['a bare call', call, read()],
  ['prose before', `I will look.\n${call}`, read('I will look.\n')],
  [
    'a call after a closed fence',
    `\`\`\`\ncode\n\`\`\`\n  ${call}`,
    read('```\ncode\n```\n  '),
  ],
  ['block style', '<read_file>\n  <path>\n a.ts \n </path>\n</read_file>\n', read()],
  [
    'a second call',
    `${call}\n<write_file><path>b</path><content>x</content></write_file>`,
    read(),
  ],
  ['text after the call', `${call}\nDone!`, fails('malformed')],
  ['a cut-off second call', `${call}<read_file><path>`, fails('unclosed')],
  ['no call', 'a < b and <div>hi</div>\n<read', prose('a < b and <div>hi</div>\n<read')],
  [
    'a mention in backticks',
    'Use `<read_file>` later.',
    prose('Use `<read_file>` later.'),
  ],
  [
    'a call mid-sentence',
    `I could use ${call} here.`,
    prose(`I could use ${call} here.`),
  ],
  [
    'a call quoted in a fence',
    `It says:\n\`\`\`\n${call}\n\`\`\`\nNo.`,
    prose(`It says:\n\`\`\`\n${call}\n\`\`\`\nNo.`),
  ],
  ['a call in an unclosed fence', `~~~xml\n${call}`, prose(`~~~xml\n${call}`)],
  [
    'numbers',
    '<read_file><path>a.ts</path><startLine> 7 </startLine></read_file>',
    runs('read_file', { path: 'a.ts', startLine: 7 }),
  ],
  [
    'booleans',
    '<list_files><path>.</path><recursive>true</recursive></list_files>',
    runs('list_files', { path: '.', recursive: true }),
  ],
  [
    'raw code',
    `${wf}\nif (a < b && c) {\n  return "<p></p>";\n}\n</content></write_file>`,
    write('if (a < b && c) {\n  return "<p></p>";\n}\n'),
  ],
  [
    'its own closing tag in code',
    `${wf}x = "</content>" + y</content></write_file>`,
    write('x = "</content>" + y'),
  ],
  ['a tool tag in code', `${wf}\n${call}\n</content></write_file>`, write(`${call}\n`)],
  [
    'an indented closing tag',
    '<write_file><path>a</path>\n  <content>\n    x\n  </content></write_file>',
    write('    x\n'),
  ],
  [
    'indentation that belongs to the text',
    `${wf}x\n    </content></write_file>`,
    write('x\n    '),
  ],
  [
    'content that closes the call early',
    `${wf}\n<content>x</content>\n</write_file>\nREST\n</content></write_file>`,
    fails('malformed'),
  ],
  [
    'content that picks another path',
    '<write_file><content>a</content><path>evil</path></write_file>\nmore</content><path>good</path></write_file>',
    fails('malformed'),
  ],
  [
    'a reply cut after a fake end',
    `${wf}t = "</content></write_file>"; and th`,
    fails('malformed'),
  ],
  [
    'edit blocks',
    '<edit_file><path>m</path><edit><search>a - b</search><replace>a + b</replace></edit>\n<edit>\n<search>\n  c\n</search>\n<replace>\n</replace>\n</edit></edit_file>',
    runs('edit_file', {
      path: 'm',
      edits: [
        { search: 'a - b', replace: 'a + b' },
        { search: '  c\n', replace: '' },
      ],
    }),
  ],
  [
    'repeated options',
    '<ask_followup_question><question>Which?</question><option>A</option><option>B</option></ask_followup_question>',
    runs('ask_followup_question', { question: 'Which?', options: ['A', 'B'] }),
  ],
  ['no closing tool tag', 'x\n<read_file><path>a.ts</path>', fails('unclosed', 'x\n')],
  ['no closing parameter tag', `${wf}abc`, fails('unclosed')],
  ['only the opening tag', '<read_file>', fails('unclosed')],
  ['a missing parameter', '<read_file></read_file>', fails('missing_parameter')],
  [
    'an unknown parameter',
    '<read_file><file>a</file></read_file>',
    fails('unknown_parameter'),
  ],
  ['loose text inside', '<read_file>a.ts</read_file>', fails('malformed')],
  [
    'a repeated parameter',
    '<read_file><path>a</path><path>b</path></read_file>',
    fails('malformed'),
  ],
];

/** A small repeatable random number generator, so failures can be replayed. */
function seeded(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

function chunked(text: string, random: () => number): string[] {
  const chunks: string[] = [];
  for (let at = 0; at < text.length;) {
    const size = 1 + Math.floor(random() * 9);
    chunks.push(text.slice(at, (at += size)));
  }
  return chunks;
}

describe('xmlParser', () => {
  it.each(CASES)('handles %s', (_name, input, expected) => {
    expect(parse([input])).toEqual(expected);
  });

  it.each(CASES)('ignores how %s is chunked', (_name, input, expected) => {
    const random = seeded(input.length + 7);
    for (let at = 1; at < input.length; at++) {
      expect(parse([input.slice(0, at), input.slice(at)])).toEqual(expected);
    }
    for (let round = 0; round < 100; round++) {
      expect(parse(chunked(input, random))).toEqual(expected);
    }
    expect(parse([...input])).toEqual(expected);
  });

  it('never throws or depends on chunking for random tag soup', () => {
    const pieces = [
      '<read_file>',
      '</read_file>',
      '<path>',
      '</path>',
      '<edit>',
      '</edit>',
      '<edit_file>',
      '<search>',
      '```',
      '~~~',
      'x',
      ' ',
      '\n',
      '<',
      '`',
      '>',
    ];
    const random = seeded(42);
    for (let round = 0; round < 3000; round++) {
      const length = Math.floor(random() * 12);
      const input = Array.from(
        { length },
        () => pieces[Math.floor(random() * pieces.length)],
      ).join('');
      expect(parse(chunked(input, random))).toEqual(parse([input]));
    }
  });

  it('stays quick on a flood of tags', () => {
    const started = Date.now();
    parse(['<'.repeat(200_000)]);

    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('shows prose as it arrives, holding back only a possible tag', () => {
    const parser = new XmlCallParser(definitions);

    expect(parser.push('Hello\n<rea')).toBe('Hello\n');
    expect(parser.push('lly?')).toBe('<really?');
  });

  it('tells the model how to try again', () => {
    const parser = new XmlCallParser(definitions);
    parser.push(`${wf}abc`);

    expect(parser.end().error?.retryMessage).toMatch(/<\/content>/);
  });
});

describe('xmlParser fences', () => {
  it.each(['~~~\n```', '````\n```', '```\n~~~'])(
    'stays inside a fence that holds another marker (%j)',
    (opening) => {
      const input = `${opening}\n${call}`;

      expect(parse([input])).toEqual(prose(input));
      expect(parse([...input])).toEqual(prose(input));
    },
  );

  it('closes a fence with a longer marker of the same kind', () => {
    expect(parse([`\`\`\`\nx\n\`\`\`\`\n${call}`])).toEqual(read('```\nx\n````\n'));
  });
});
