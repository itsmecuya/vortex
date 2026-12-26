/**
 * Pure-JS, Android-ARM64-compatible Document Generator & Validator for WA AGENT.
 *
 * Supported formats (zero native C++/Rust dependencies):
 *  - pdf  (via pdf-lib, PDF 1.4+)
 *  - docx (via docx, OOXML WordprocessingML)
 *  - xlsx (via jszip, OOXML SpreadsheetML with safe XML escaping & formula neutralization)
 *  - pptx (via jszip, OOXML PresentationML 16:9 slide deck)
 *  - csv  (RFC 4180 UTF-8 with formula-injection neutralization)
 *  - md   (UTF-8 Markdown)
 *  - txt  (UTF-8 plain text)
 */
import JSZip from 'jszip';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export type DocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'md' | 'txt';

export interface DocumentSlideInput {
  title: string;
  bullets: string[];
}

export interface GenerateDocumentInput {
  format: DocumentFormat;
  title: string;
  subtitle?: string;
  author?: string;
  body?: string;
  sections?: Array<{ heading: string; paragraphs: string[]; bullets?: string[] }>;
  table?: {
    sheetName?: string;
    headers: string[];
    rows: Array<Array<string | number | boolean | null | undefined>>;
  };
  slides?: DocumentSlideInput[];
}

export interface GeneratedDocumentResult {
  format: DocumentFormat;
  mimeType: string;
  extension: string;
  fileName: string;
  buffer: Buffer;
  sizeBytes: number;
  validated: boolean;
  validationDetail: string;
}

export const DOCUMENT_MIME_TYPES: Record<DocumentFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

export function sanitizeDocumentFileName(rawTitle: string, ext: string): string {
  const base = String(rawTitle || 'wa-agent-document')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const safeBase = base || 'wa-agent-document';
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'txt';
  return `${safeBase}.${safeExt}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) in exported cells.
 */
function neutralizeFormulaCell(raw: string): string {
  if (!raw) return raw;
  const first = raw[0];
  if (first === '=' || first === '+' || first === '-' || first === '@' || first === '\t' || first === '\r') {
    return `'${raw}`;
  }
  return raw;
}

function toWinAnsiSafe(text: string): string {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, '?');
}

function wrapTextLines(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureWidth(candidate) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function normalizeSections(input: GenerateDocumentInput): Array<{
  heading: string;
  paragraphs: string[];
  bullets: string[];
}> {
  if (Array.isArray(input.sections) && input.sections.length > 0) {
    return input.sections.map((s) => ({
      heading: String(s.heading ?? '').trim(),
      paragraphs: (s.paragraphs ?? []).map((p) => String(p ?? '').trim()).filter(Boolean),
      bullets: (s.bullets ?? []).map((b) => String(b ?? '').trim()).filter(Boolean),
    }));
  }
  const body = String(input.body ?? '').trim();
  if (!body) return [];
  const paragraphs = body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  return [{ heading: '', paragraphs, bullets: [] }];
}

function normalizeTable(input: GenerateDocumentInput): {
  sheetName: string;
  headers: string[];
  rows: string[][];
} {
  if (input.table && Array.isArray(input.table.headers) && input.table.headers.length > 0) {
    return {
      sheetName: String(input.table.sheetName || 'WA AGENT').slice(0, 31).replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet1',
      headers: input.table.headers.map((h) => String(h ?? '')),
      rows: (input.table.rows ?? []).map((row) =>
        input.table!.headers.map((_, idx) => {
          const v = row[idx];
          return v === null || v === undefined ? '' : String(v);
        })
      ),
    };
  }
  const sections = normalizeSections(input);
  const rows: string[][] = [];
  for (const s of sections) {
    for (const p of s.paragraphs) {
      rows.push([s.heading || 'Content', p]);
    }
    for (const b of s.bullets) {
      rows.push([s.heading || 'Point', b]);
    }
  }
  if (rows.length === 0) {
    rows.push(['Title', input.title || 'WA AGENT']);
  }
  return {
    sheetName: 'WA AGENT',
    headers: ['Section', 'Content'],
    rows,
  };
}

function normalizeSlides(input: GenerateDocumentInput): DocumentSlideInput[] {
  if (Array.isArray(input.slides) && input.slides.length > 0) {
    return input.slides.map((s) => ({
      title: String(s.title ?? 'Slide').trim() || 'Slide',
      bullets: (s.bullets ?? []).map((b) => String(b ?? '').trim()).filter(Boolean),
    }));
  }
  const sections = normalizeSections(input);
  const out: DocumentSlideInput[] = [
    {
      title: input.title || 'WA AGENT Presentation',
      bullets: [
        input.subtitle || 'Generated by WA AGENT Document Studio',
        `Author: ${input.author || 'WA AGENT'}`,
      ],
    },
  ];
  for (const sec of sections) {
    const items = [...sec.bullets, ...sec.paragraphs].slice(0, 6);
    if (items.length === 0 && !sec.heading) continue;
    out.push({
      title: sec.heading || input.title || 'Details',
      bullets: items.length > 0 ? items : ['(No content)'],
    });
  }
  return out;
}

function excelColName(indexZero: number): string {
  let n = indexZero;
  let col = '';
  while (n >= 0) {
    col = String.fromCharCode((n % 26) + 65) + col;
    n = Math.floor(n / 26) - 1;
  }
  return col;
}

async function buildPdfBuffer(input: GenerateDocumentInput): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(toWinAnsiSafe(input.title || 'WA AGENT Document'));
  pdfDoc.setAuthor(toWinAnsiSafe(input.author || 'WA AGENT'));
  pdfDoc.setCreator('WA AGENT Document Studio');

  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 52;
  const contentWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 24) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  // Title block
  const titleLines = wrapTextLines(toWinAnsiSafe(input.title || 'WA AGENT Document'), contentWidth, (s) =>
    bold.widthOfTextAtSize(s, 20)
  );
  for (const line of titleLines) {
    ensureSpace(26);
    page.drawText(line, { x: margin, y, size: 20, font: bold, color: rgb(0.11, 0.12, 0.15) });
    y -= 26;
  }

  if (input.subtitle) {
    const subLines = wrapTextLines(toWinAnsiSafe(input.subtitle), contentWidth, (s) =>
      regular.widthOfTextAtSize(s, 11)
    );
    for (const line of subLines) {
      ensureSpace(16);
      page.drawText(line, { x: margin, y, size: 11, font: regular, color: rgb(0.35, 0.25, 0.85) });
      y -= 16;
    }
  }

  y -= 6;
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: rgb(0.84, 0.84, 0.90),
  });
  y -= 18;

  const sections = normalizeSections(input);
  for (const sec of sections) {
    if (sec.heading) {
      ensureSpace(24);
      const hLines = wrapTextLines(toWinAnsiSafe(sec.heading), contentWidth, (s) =>
        bold.widthOfTextAtSize(s, 13)
      );
      for (const line of hLines) {
        page.drawText(line, { x: margin, y, size: 13, font: bold, color: rgb(0.15, 0.16, 0.22) });
        y -= 18;
      }
      y -= 2;
    }

    for (const para of sec.paragraphs) {
      const pLines = wrapTextLines(toWinAnsiSafe(para), contentWidth, (s) =>
        regular.widthOfTextAtSize(s, 10.5)
      );
      for (const line of pLines) {
        ensureSpace(15);
        page.drawText(line, { x: margin, y, size: 10.5, font: regular, color: rgb(0.20, 0.22, 0.28) });
        y -= 15;
      }
      y -= 6;
    }

    for (const bullet of sec.bullets) {
      const bLines = wrapTextLines(toWinAnsiSafe(`* ${bullet}`), contentWidth - 10, (s) =>
        regular.widthOfTextAtSize(s, 10.5)
      );
      for (const line of bLines) {
        ensureSpace(15);
        page.drawText(line, { x: margin + 8, y, size: 10.5, font: regular, color: rgb(0.20, 0.22, 0.28) });
        y -= 15;
      }
      y -= 2;
    }
    y -= 6;
  }

  if (input.table && input.table.headers.length > 0) {
    const tbl = normalizeTable(input);
    ensureSpace(32);
    const colWidth = contentWidth / Math.max(1, tbl.headers.length);
    page.drawText(toWinAnsiSafe(tbl.headers.join(' | ')), {
      x: margin,
      y,
      size: 9.5,
      font: bold,
      color: rgb(0.12, 0.13, 0.18),
    });
    y -= 14;
    for (const row of tbl.rows.slice(0, 200)) {
      ensureSpace(14);
      const lineText = toWinAnsiSafe(row.map((c) => c.slice(0, 40)).join(' | '));
      page.drawText(lineText.slice(0, Math.floor(colWidth * tbl.headers.length / 4.2)), {
        x: margin,
        y,
        size: 9,
        font: regular,
        color: rgb(0.25, 0.27, 0.33),
      });
      y -= 13;
    }
  }

  // Footer page numbers
  const pages = pdfDoc.getPages();
  pages.forEach((p, idx) => {
    const footer = `WA AGENT  |  Page ${idx + 1} of ${pages.length}`;
    p.drawText(footer, {
      x: margin,
      y: 26,
      size: 8.5,
      font: regular,
      color: rgb(0.45, 0.48, 0.56),
    });
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function buildDocxBuffer(input: GenerateDocumentInput): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: input.title || 'WA AGENT Document',
      heading: HeadingLevel.TITLE,
      spacing: { after: 140 },
    }),
  ];

  if (input.subtitle) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: input.subtitle, color: '5B3FD9', italics: true })],
        spacing: { after: 200 },
      })
    );
  }

  const sections = normalizeSections(input);
  for (const sec of sections) {
    if (sec.heading) {
      children.push(
        new Paragraph({
          text: sec.heading,
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 180, after: 100 },
        })
      );
    }
    for (const para of sec.paragraphs) {
      children.push(
        new Paragraph({
          text: para,
          spacing: { after: 120 },
        })
      );
    }
    for (const b of sec.bullets) {
      children.push(
        new Paragraph({
          text: b,
          bullet: { level: 0 },
          spacing: { after: 60 },
        })
      );
    }
  }

  if (input.table && input.table.headers.length > 0) {
    const tbl = normalizeTable(input);
    const headerRow = new TableRow({
      children: tbl.headers.map(
        (h) =>
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
          })
      ),
    });
    const bodyRows = tbl.rows.map(
      (row) =>
        new TableRow({
          children: row.map(
            (cell) =>
              new TableCell({
                children: [new Paragraph({ text: cell })],
              })
          ),
        })
    );
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...bodyRows],
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 240 },
      children: [
        new TextRun({
          text: `Generated by WA AGENT Document Studio · ${input.author || '@ITSME.CUYA - SURYA ALFARIZKY'}`,
          size: 16,
          color: '6B7280',
        }),
      ],
    })
  );

  const doc = new Document({
    creator: input.author || 'WA AGENT',
    title: input.title || 'WA AGENT Document',
    sections: [{ children }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

async function buildXlsxBuffer(input: GenerateDocumentInput): Promise<Buffer> {
  const tbl = normalizeTable(input);
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(tbl.sheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF5B3FD9"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`
  );

  const rowXmls: string[] = [];
  const allRows: Array<{ cells: string[]; header: boolean }> = [
    { cells: tbl.headers, header: true },
    ...tbl.rows.map((r) => ({ cells: r, header: false })),
  ];

  allRows.forEach((rowObj, rIdx) => {
    const rowNum = rIdx + 1;
    const cellXmls = rowObj.cells.map((raw, cIdx) => {
      const ref = `${excelColName(cIdx)}${rowNum}`;
      const styleAttr = rowObj.header ? ' s="1"' : '';
      const safe = escapeXml(neutralizeFormulaCell(raw));
      return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${safe}</t></is></c>`;
    });
    rowXmls.push(`<row r="${rowNum}">${cellXmls.join('')}</row>`);
  });

  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`
  );

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function buildPptxBuffer(input: GenerateDocumentInput): Promise<Buffer> {
  const slides = normalizeSlides(input);
  const zip = new JSZip();

  const slideOverrides = slides
    .map(
      (_, i) =>
        `  <Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('\n');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
${slideOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  const sldIds = slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
    .join('');

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>${sldIds}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`
  );

  const presRels = slides
    .map(
      (_, i) =>
        `  <Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    )
    .join('\n');

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${presRels}
</Relationships>`
  );

  slides.forEach((slide, idx) => {
    const bulletParas = slide.bullets
      .map(
        (b) => `<a:p><a:r><a:rPr lang="en-US" sz="2000"/><a:t>• ${escapeXml(b)}</a:t></a:r></a:p>`
      )
      .join('');
    zip.file(
      `ppt/slides/slide${idx + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="457200"/><a:ext cx="10820400" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="3200" b="1"/><a:t>${escapeXml(slide.title)}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="1524000"/><a:ext cx="10820400" cy="4572000"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/>${bulletParas}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
    );
  });

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function buildCsvBuffer(input: GenerateDocumentInput): Buffer {
  const tbl = normalizeTable(input);
  const esc = (v: string) => {
    const safe = neutralizeFormulaCell(v);
    if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
    return safe;
  };
  const lines = [
    tbl.headers.map(esc).join(','),
    ...tbl.rows.map((r) => r.map(esc).join(',')),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

function buildMarkdownBuffer(input: GenerateDocumentInput): Buffer {
  const out: string[] = [`# ${input.title || 'WA AGENT Document'}`, ''];
  if (input.subtitle) {
    out.push(`> ${input.subtitle}`, '');
  }
  const sections = normalizeSections(input);
  for (const sec of sections) {
    if (sec.heading) out.push(`## ${sec.heading}`, '');
    for (const p of sec.paragraphs) out.push(p, '');
    for (const b of sec.bullets) out.push(`- ${b}`);
    if (sec.bullets.length > 0) out.push('');
  }
  if (input.table && input.table.headers.length > 0) {
    const tbl = normalizeTable(input);
    out.push(`| ${tbl.headers.join(' | ')} |`);
    out.push(`| ${tbl.headers.map(() => '---').join(' | ')} |`);
    for (const r of tbl.rows) out.push(`| ${r.join(' | ')} |`);
    out.push('');
  }
  out.push('---', `_Generated by WA AGENT Document Studio · ${input.author || 'WA AGENT'}_`);
  return Buffer.from(out.join('\n'), 'utf8');
}

function buildTxtBuffer(input: GenerateDocumentInput): Buffer {
  const out: string[] = [input.title || 'WA AGENT Document', '='.repeat(Math.min(60, (input.title || 'WA AGENT').length)), ''];
  if (input.subtitle) out.push(input.subtitle, '');
  const sections = normalizeSections(input);
  for (const sec of sections) {
    if (sec.heading) out.push(sec.heading.toUpperCase(), '-'.repeat(Math.min(48, sec.heading.length)));
    for (const p of sec.paragraphs) out.push(p, '');
    for (const b of sec.bullets) out.push(`* ${b}`);
    if (sec.bullets.length > 0) out.push('');
  }
  if (input.table && input.table.headers.length > 0) {
    const tbl = normalizeTable(input);
    out.push(tbl.headers.join('\t'));
    for (const r of tbl.rows) out.push(r.join('\t'));
    out.push('');
  }
  out.push(`Generated by WA AGENT Document Studio`);
  return Buffer.from(out.join('\n'), 'utf8');
}

export async function validateGeneratedDocument(
  format: DocumentFormat,
  buffer: Buffer
): Promise<{ valid: boolean; detail: string }> {
  if (!buffer || buffer.length === 0) {
    return { valid: false, detail: 'Empty document buffer.' };
  }
  if (format === 'pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') return { valid: false, detail: 'Invalid PDF header.' };
    return { valid: true, detail: `Valid PDF (${buffer.length} bytes)` };
  }
  if (format === 'docx' || format === 'xlsx' || format === 'pptx') {
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return { valid: false, detail: `Invalid OOXML ZIP signature for ${format}.` };
    }
    try {
      const zip = await JSZip.loadAsync(buffer);
      const requiredPart =
        format === 'docx'
          ? 'word/document.xml'
          : format === 'xlsx'
            ? 'xl/worksheets/sheet1.xml'
            : 'ppt/presentation.xml';
      if (!zip.files[requiredPart] || !zip.files['[Content_Types].xml']) {
        return { valid: false, detail: `Missing required OOXML part: ${requiredPart}` };
      }
      return { valid: true, detail: `Valid OOXML ${format.toUpperCase()} (${Object.keys(zip.files).length} parts)` };
    } catch {
      return { valid: false, detail: `Corrupt ZIP container for ${format}.` };
    }
  }
  return { valid: true, detail: `Valid UTF-8 ${format.toUpperCase()} (${buffer.length} bytes)` };
}

export async function generateDocument(input: GenerateDocumentInput): Promise<GeneratedDocumentResult> {
  const format = input.format;
  let buffer: Buffer;
  switch (format) {
    case 'pdf':
      buffer = await buildPdfBuffer(input);
      break;
    case 'docx':
      buffer = await buildDocxBuffer(input);
      break;
    case 'xlsx':
      buffer = await buildXlsxBuffer(input);
      break;
    case 'pptx':
      buffer = await buildPptxBuffer(input);
      break;
    case 'csv':
      buffer = buildCsvBuffer(input);
      break;
    case 'md':
      buffer = buildMarkdownBuffer(input);
      break;
    case 'txt':
      buffer = buildTxtBuffer(input);
      break;
    default:
      throw new Error(`Unsupported document format: ${String(format)}`);
  }

  const check = await validateGeneratedDocument(format, buffer);
  if (!check.valid) {
    throw new Error(`Generated document validation failed: ${check.detail}`);
  }

  return {
    format,
    mimeType: DOCUMENT_MIME_TYPES[format],
    extension: format,
    fileName: sanitizeDocumentFileName(input.title, format),
    buffer,
    sizeBytes: buffer.length,
    validated: true,
    validationDetail: check.detail,
  };
}
