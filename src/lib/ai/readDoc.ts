/** Turns the student's typed answer file into plain text (keeping headings / list markers as hints for the AI). */
import { loadPdf } from '../sourceDoc';

export interface ReadOptions {
  /**
   * 'ai' (default) keeps markdown-style heading markers as hints for the model.
   * 'handwrite' returns text meant to be written out as-is: no "#" markers, headings underlined with \U…\E.
   */
  for?: 'ai' | 'handwrite';
  /** handwrite mode only: underline headings with the \U…\E markup (needs "math markup" switched on) */
  underlineHeadings?: boolean;
}

/** drop markdown syntax from a plain-text / .md file so it can be written out by hand */
function stripMarkdown(text: string, underline: boolean): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => {
      const m = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
      if (m) return underline && m[1] ? `\\U${m[1]}\\E` : m[1];
      return line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`]+)`/g, '$1');
    })
    .join('\n');
}

function htmlToText(html: string, handwrite: boolean, underline: boolean): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: string[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const t = child.textContent?.trim() ?? '';
        if (handwrite) out.push(underline && t ? `\\U${t}\\E` : t);
        else out.push('#'.repeat(+tag[1]) + ' ' + t);
      }
      else if (tag === 'p') {
        // blank line between paragraphs when writing it out by hand
        if (handwrite && out.length && out[out.length - 1] !== '') out.push('');
        const t = child.textContent?.replace(/\s+\n/g, '\n').trim();
        if (t) out.push(t);
      } else if (tag === 'ul' || tag === 'ol') {
        Array.from(child.children).forEach((li, i) => out.push((tag === 'ol' ? `${i + 1}. ` : '- ') + (li.textContent ?? '').trim()));
      } else if (tag === 'table') {
        child.querySelectorAll('tr').forEach((tr) =>
          out.push(Array.from(tr.children).map((c) => (c.textContent ?? '').trim()).join(' | ')),
        );
      } else walk(child);
    }
  };
  walk(doc.body);
  return out.join('\n');
}

const RE_LIST_START = /^\s*(?:[-•*·]|\(?\d{1,3}[.)]|\(?[a-hA-H][.)]|Q\d|Question\s*\d)\s/;

/** PDF text comes as visual lines; glue wrapped lines back into paragraphs. */
function pdfToParagraphs(pages: { lines: { text: string; top: number; bottom: number; fh: number }[] }[]): string {
  let out = '';
  for (const pg of pages) {
    let prev: { text: string; bottom: number; fh: number } | null = null;
    for (const l of pg.lines) {
      if (!prev) {
        out += (out ? '\n\n' : '') + l.text;
      } else {
        const gap = l.top - prev.bottom;
        if (gap > prev.fh * 0.9) out += '\n\n' + l.text; // paragraph gap
        else if (RE_LIST_START.test(l.text)) out += '\n' + l.text; // new list item / question
        else if (/\w-$/.test(out) && /^[a-z]/.test(l.text)) out = out.slice(0, -1) + l.text; // hyphenated wrap
        else out += ' ' + l.text; // wrapped line of the same paragraph
      }
      prev = l;
    }
  }
  return out.trim();
}

export async function readAnswerFile(file: File, opts: ReadOptions = {}): Promise<{ text: string; warning?: string }> {
  const hw = opts.for === 'handwrite';
  const ul = !!opts.underlineHeadings;
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) {
    const mammoth = (await import('mammoth/mammoth.browser.min.js')).default;
    const r = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    const text = htmlToText(r.value, hw, ul);
    return {
      text,
      warning: 'Word equations and images are not read; if your answers contain them, paste those parts in as text.',
    };
  }
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    const doc = await loadPdf(file);
    try {
      const text = hw
        ? pdfToParagraphs(doc.pages.map((p) => ({ lines: p.lines })))
        : doc.pages.map((p) => p.lines.map((l) => l.text).join('\n')).join('\n\n');
      if (!text.trim()) throw new Error('That PDF has no text layer (it is probably a scan).');
      return { text };
    } finally {
      doc.destroy();
    }
  }
  if (name.endsWith('.doc') || name.endsWith('.odt') || name.endsWith('.pages')) {
    throw new Error('Please save it as .docx, PDF or plain text first.');
  }
  const raw = await file.text();
  return { text: hw ? stripMarkdown(raw, ul) : raw };
}

