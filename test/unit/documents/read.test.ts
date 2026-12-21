import { describe, expect, it } from 'vitest';
import { documentKind, documentText } from '../../../src/core/documents/read';
import { readZip, writeZip } from '../../../src/core/documents/zip';
import { DocumentError } from '../../../src/core/errors';

const office = (files: Record<string, string>) =>
  writeZip(
    Object.entries(files).map(([name, text]) => ({
      name,
      data: new TextEncoder().encode(text),
    })),
  );

const docx = office({
  'word/document.xml':
    '<w:document><w:body>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Plan</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">Fish &amp; </w:t></w:r><w:r><w:t>chips</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>first</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>Age</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '</w:body></w:document>',
});

const xlsx = office({
  'xl/workbook.xml':
    '<workbook><sheets><sheet name="Marks" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':
    '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml':
    '<sst><si><t>Name</t></si><si><r><t>Ta</t></r><r><t>ha</t></r></si></sst>',
  'xl/styles.xml':
    '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml':
    '<worksheet><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>a,b</t></is></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>91</v></c><c r="C2" s="1"><v>45292</v></c></row>' +
    '<row r="3"><c r="B3"><f>SUM(B2:B2)</f></c></row>' +
    '</sheetData></worksheet>',
});

const pptx = office({
  'ppt/slides/slide10.xml': '<p:sld><a:p><a:r><a:t>Ten</a:t></a:r></a:p></p:sld>',
  'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Two</a:t></a:r></a:p></p:sld>',
});

describe('documents/zip', () => {
  it('reads back what it wrote', () => {
    const zip = readZip(office({ 'a/b.txt': 'hello hello hello' }));
    expect(zip.text('a/b.txt')).toBe('hello hello hello');
    expect(zip.names).toEqual(['a/b.txt']);
    expect(zip.text('missing')).toBeUndefined();
  });

  it('refuses bytes that are not a zip', () => {
    expect(() => readZip(new Uint8Array([1, 2, 3]))).toThrow(DocumentError);
  });

  it('refuses a part that unpacks to far more than allowed', () => {
    const bomb = office({ 'word/document.xml': 'a'.repeat(30 * 1024 * 1024) });
    expect(() => readZip(bomb).text('word/document.xml')).toThrow(DocumentError);
  });
});

describe('documents/read', () => {
  it('knows documents by their ending', () => {
    expect(documentKind('A/Report.DOCX')).toBe('docx');
    expect(documentKind('x.pdf')).toBe('pdf');
    expect(documentKind('old.doc')).toBe('old');
    expect(documentKind('a.ts')).toBeUndefined();
  });

  it('takes headings, lists and tables out of a Word file', async () => {
    expect(await documentText('plan.docx', docx)).toBe(
      '# Plan\nFish & chips\n- first\nName | Age',
    );
  });

  it('takes sheets out of an Excel file as rows with commas', async () => {
    expect(await documentText('m.xlsx', xlsx)).toBe(
      '## Sheet: Marks\nName,,"a,b"\nTaha,91,2024-01-01\n,=SUM(B2:B2)',
    );
  });

  it('takes slides out of a PowerPoint file in their order', async () => {
    expect(await documentText('s.pptx', pptx)).toBe('## Slide 1\nTwo\n\n## Slide 2\nTen');
  });

  it('says what to do with an old format', async () => {
    await expect(documentText('old.doc', docx)).rejects.toThrow(DocumentError);
  });

  it('says so when a Word file is damaged', async () => {
    await expect(documentText('x.docx', office({ 'a.txt': 'a' }))).rejects.toThrow(
      DocumentError,
    );
  });

  it('refuses a PDF when no PDF reader is plugged in', async () => {
    await expect(documentText('x.pdf', new Uint8Array([1]))).rejects.toThrow(
      DocumentError,
    );
  });
});
