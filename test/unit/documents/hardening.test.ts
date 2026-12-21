import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makePdf } from '../../../src/core/documents/pdfWrite';
import { documentText } from '../../../src/core/documents/read';
import { makeSheet } from '../../../src/core/documents/writeSheet';
import { makeWord } from '../../../src/core/documents/writeWord';
import { readZip, writeZip } from '../../../src/core/documents/zip';
import { createToolRegistry } from '../../../src/core/tools';
import type { ApprovalRequest } from '../../../src/core/ports';
import { nodeFileSystem } from '../../fakes/nodeFileSystem';

const sheetXml = (csv: string) =>
  readZip(makeSheet(csv)).text('xl/worksheets/sheet1.xml') ?? '';

describe('documents/pdfWrite', () => {
  it('stays quick with a very long word', async () => {
    const started = Date.now();
    await makePdf('```\n' + 'x'.repeat(50_000) + '\n```\n' + 'y'.repeat(50_000));
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 20_000);
});

describe('documents/writeSheet formulas', () => {
  it.each([
    '== Summary ==',
    '=== TOTAL ===',
    '=SUM(A1:A2',
    '=A1;B1',
    '=Total: 5',
    '=A1+',
    '= ',
    '=SUM(A1))',
    '=Wow!5',
    '=Sheet1!TRUE',
    '=SUM()',
    "='a|b'!A1",
    `="${'x'.repeat(300)}"`,
  ])('writes %s as plain words', (value) => {
    expect(sheetXml(value)).not.toContain('<f>');
  });

  it.each([
    '=SUM(D2:D4)',
    '=B2*C2',
    '=ROUND(AVERAGE(A1:A9),2)',
    "='My Sheet'!A1+Sales!B2",
    '=IF(A1>=10,"yes","no")',
    '=-A1*10%',
    '=SUM(A:A)/COUNT($B$1:$B$9)',
    '=TODAY()-A1',
  ])('keeps %s as a formula', (value) => {
    expect(sheetXml(`"${value.replace(/"/g, '""')}"`)).toContain('<f>');
  });

  it('forgives spaces after commas', () => {
    const xml = sheetXml('Masala chai, 120, =SUM(B1:B1), "b, c"');
    expect(xml).toContain('<v>120</v>');
    expect(xml).toContain('<f>SUM(B1:B1)</f>');
    expect(xml).toContain('>b, c</t>');
  });

  it('stays within what Excel can open', async () => {
    const long = sheetXml('a'.repeat(40_000));
    expect(long.length).toBeLessThan(34_000);
    expect(() => makeSheet('a\n'.repeat(200_000))).not.toThrow();
    expect(await documentText('x.xlsx', makeSheet("## Sheet: 'q'\n1"))).toBe(
      '## Sheet: q\n1',
    );
  });
});

describe('documents/writeWord', () => {
  it('starts every numbered list again at 1', () => {
    const zip = readZip(makeWord('1. a\n2. b\ntext\n1. c'));
    const body = zip.text('word/document.xml') ?? '';
    const ids = [...body.matchAll(/<w:numId w:val="(\d+)"/g)].map((m) => m[1]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(zip.text('word/numbering.xml')).toContain('w:startOverride');
  });
});

describe('documents/writeWord steps', () => {
  it('keeps counting past bullets and code between the steps', () => {
    const body =
      readZip(makeWord('1. a\n- detail\n```\nx\n```\n2. b')).text('word/document.xml') ??
      '';
    expect([...body.matchAll(/<w:numId w:val="2"/g)]).toHaveLength(2);
  });
});

describe('documents/readSheet', () => {
  it('stops before one repeated text fills the memory', async () => {
    const part = (name: string, text: string) => ({
      name,
      data: new TextEncoder().encode(text),
    });
    const cell = '<c t="s"><v>0</v></c>';
    const bomb = writeZip([
      part('xl/workbook.xml', '<workbook><sheet name="a" r:id="r1"/></workbook>'),
      part(
        'xl/_rels/workbook.xml.rels',
        '<Relationship Id="r1" Target="worksheets/sheet1.xml"/>',
      ),
      part('xl/sharedStrings.xml', `<sst><si><t>${'z'.repeat(1_000_000)}</t></si></sst>`),
      part(
        'xl/worksheets/sheet1.xml',
        `<sheetData>${`<row>${cell.repeat(100)}</row>`.repeat(100)}</sheetData>`,
      ),
    ]);
    const text = await documentText('b.xlsx', bomb);
    expect(text.length).toBeLessThan(3_000_000);
    expect(text).toContain('[cut off');
  });
});

describe('tools/createDocument guards', () => {
  it('marks a document in a settings folder as sensitive', async () => {
    const root = await mkdtemp(join(tmpdir(), 'karigar-doc-'));
    const asked: ApprovalRequest[] = [];
    const session = { sensitiveWritten: false };
    await createToolRegistry().execute(
      'create_document',
      { path: '.vscode/x.docx', content: 'x' },
      'agent',
      {
        fs: nodeFileSystem,
        root,
        session,
        approval: {
          request: async (request) => {
            asked.push(request);
            return { approved: true };
          },
        },
      },
    );
    await rm(root, { recursive: true, force: true });
    expect(asked[0]).toMatchObject({ kind: 'write', sensitive: true });
    expect(session.sensitiveWritten).toBe(true);
  });
});
