/**
 * Handwriting sample template: a printable 2-page sheet with one labelled box per character.
 * The geometry is shared with extract.ts, which cuts the boxes out of the filled-in sheet.
 * All numbers are PDF points, origin top-left.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export const PAGE = { w: 612, h: 792 };
/** centres of the four corner registration squares (TL, TR, BR, BL) */
export const MARKS: [number, number][] = [
  [24, 24],
  [588, 24],
  [588, 768],
  [24, 768],
];
export const MARK_SIZE = 14;
/** small square at the top centre that identifies page 2 */
export const PAGE2_MARK = { x: 306, y: 24, size: 10 };

export const GRID = { left: 36, top: 56, cols: 6, rows: 8, cw: 90, ch: 86, label: 12, padX: 3 };
export const PER_PAGE = GRID.cols * GRID.rows;
/** writing area of one cell (relative to its own top-left), baseline & x-height guide positions */
export const WRITE = { w: GRID.cw - 2 * GRID.padX, h: 72, baseline: 46, xheight: 22 };

export const CHARS: string[] = [
  ...Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)),
  '×',
  '÷',
];
export const PAGES = Math.ceil(CHARS.length / PER_PAGE);

const NAMES: Record<string, string> = {
  '0': 'zero', '1': 'one', 'l': 'lower L', 'I': 'capital i', 'O': 'capital o', '|': 'pipe',
  '!': 'exclamation', '"': 'double quote', '#': 'hash', '$': 'dollar', '%': 'percent', '&': 'and',
  "'": 'apostrophe', '(': 'open paren', ')': 'close paren', '*': 'asterisk', '+': 'plus', ',': 'comma',
  '-': 'hyphen', '.': 'period', '/': 'slash', ':': 'colon', ';': 'semicolon', '<': 'less than',
  '=': 'equals', '>': 'greater than', '?': 'question', '@': 'at', '[': 'open bracket', '\\': 'backslash',
  ']': 'close bracket', '^': 'caret', '_': 'underscore', '`': 'backtick', '{': 'open brace', '}': 'close brace',
  '~': 'tilde', '×': 'times', '÷': 'divide',
};

/** top-left of the writing area of character #index in template coordinates */
export function writeOrigin(index: number) {
  const page = Math.floor(index / PER_PAGE);
  const k = index % PER_PAGE;
  const col = k % GRID.cols;
  const row = Math.floor(k / GRID.cols);
  return {
    page,
    x: GRID.left + col * GRID.cw + GRID.padX,
    y: GRID.top + row * GRID.ch + GRID.label,
  };
}

export async function makeTemplatePdf(): Promise<Blob> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const Y = (top: number) => PAGE.h - top;

  for (let p = 0; p < PAGES; p++) {
    const page = pdf.addPage([PAGE.w, PAGE.h]);
    for (const [cx, cy] of MARKS) {
      page.drawRectangle({ x: cx - MARK_SIZE / 2, y: Y(cy + MARK_SIZE / 2), width: MARK_SIZE, height: MARK_SIZE, color: rgb(0, 0, 0) });
    }
    if (p === 1) {
      const m = PAGE2_MARK;
      page.drawRectangle({ x: m.x - m.size / 2, y: Y(m.y + m.size / 2), width: m.size, height: m.size, color: rgb(0, 0, 0) });
    }
    page.drawText(`Handwriting template  -  page ${p + 1} of ${PAGES}`, { x: 44, y: Y(46), size: 10, font: bold, color: rgb(0.15, 0.15, 0.15) });
    page.drawText('Write ONE character per box, resting on the blue line. Lowercase letters should reach about the dashed line. Use a dark pen.', {
      x: 44, y: Y(55), size: 6.5, font, color: rgb(0.4, 0.4, 0.4),
    });

    for (let k = 0; k < PER_PAGE; k++) {
      const idx = p * PER_PAGE + k;
      if (idx >= CHARS.length) break;
      const ch = CHARS[idx];
      const col = k % GRID.cols;
      const row = Math.floor(k / GRID.cols);
      const x0 = GRID.left + col * GRID.cw;
      const y0 = GRID.top + row * GRID.ch;
      page.drawRectangle({
        x: x0 + 1, y: Y(y0 + GRID.ch - 2), width: GRID.cw - 2, height: GRID.ch - 4,
        borderColor: rgb(0.84, 0.84, 0.84), borderWidth: 0.5,
      });
      page.drawText(ch, { x: x0 + 5, y: Y(y0 + 9), size: 9, font: bold, color: rgb(0.25, 0.25, 0.25) });
      const name = NAMES[ch];
      if (name) page.drawText(name, { x: x0 + 17, y: Y(y0 + 9), size: 6, font, color: rgb(0.5, 0.5, 0.5) });
      const o = writeOrigin(idx);
      const by = o.y + WRITE.baseline;
      page.drawLine({ start: { x: o.x, y: Y(by) }, end: { x: o.x + WRITE.w, y: Y(by) }, thickness: 0.8, color: rgb(0.72, 0.82, 1) });
      page.drawLine({
        start: { x: o.x, y: Y(by - WRITE.xheight) },
        end: { x: o.x + WRITE.w, y: Y(by - WRITE.xheight) },
        thickness: 0.6,
        color: rgb(0.85, 0.9, 1),
        dashArray: [3, 2],
      });
    }
  }
  const bytes = await pdf.save();
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}
