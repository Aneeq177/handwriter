/**
 * Works out where the questions are in an uploaded document and where the empty
 * space for each answer is.
 *
 * Heuristics (all on the PDF text layer, nothing leaves the browser):
 *  1. Find lines that look like question starts ("1.", "1)", "(1)", "Q1", "Question 1:", "Problem 2:" ...).
 *     Candidates must form a sequence 1,2,3... and share a left edge, so numbered lists
 *     inside a question body are not mistaken for questions.
 *  2. Inside each question look for sub-parts "(a)", "(b)" / "a." "b." and treat them as questions too.
 *  3. The answer space for a question = everything between the last line of its text and the
 *     start of the next question (or the page footer), continuing across pages when needed.
 *  4. If the question is followed by an "Answer:" label, writing starts right after that label.
 */
import type { PageRect } from './handwriting';
import type { DocPage, TextLine } from './sourceDoc';

export interface Field {
  id: string;
  label: string;
  /** first words of the question, for display */
  snippet: string;
  /** the full question text as printed on the worksheet (sub-parts include their parent's intro); used by the AI */
  text: string;
  rects: PageRect[];
  custom?: boolean;
}

export interface Detection {
  fields: Field[];
  /** median text height of the document in pt */
  bodySize: number;
  note: string;
}

interface Anchor {
  id: string;
  label: string;
  p: number;
  i: number;
  line: TextLine;
  level: 1 | 2;
  parent?: string;
  hasParts?: boolean;
}

interface Cand {
  num: number;
  p: number;
  i: number;
  line: TextLine;
}

const RE_KEYWORD = /^\s*(?:question|problem|exercise|prob|task|q)\s*\.?\s*#?\s*(\d{1,3})\b(?!\.\d)/i;
const RE_NUM = /^\s*\(?(\d{1,3})[.)](?:\s+\S|\s*$)/;
const RE_SUBPART = /^\s*\(?([a-h])[.)](?:\s+\S|\s*$)/;
const RE_FILLER = /^[\s_.\-–—=·•…~]+$/;
const RE_ANSWER_LABEL = /^\s*(?:answers?|ans|solution|sol|response|your answer)\s*[:.\-–]?\s*[_.\s]*$/i;

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const quantile = (a: number[], q: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};

function bestChain(cands: Cand[], startMax: number): Cand[] {
  let best: Cand[] = [];
  for (let s = 0; s < Math.min(cands.length, 5); s++) {
    if (cands[s].num > startMax) continue;
    const x0 = cands[s].line.x0;
    const out = [cands[s]];
    let exp = cands[s].num + 1;
    for (let k = s + 1; k < cands.length; k++) {
      if (cands[k].num === exp && Math.abs(cands[k].line.x0 - x0) <= 6) {
        out.push(cands[k]);
        exp++;
      }
    }
    if (out.length > best.length) best = out;
  }
  return best;
}

export function detectFields(pages: DocPage[]): Detection {
  const allLines = pages.flatMap((p) => p.lines);
  const bodySize = median(allLines.filter((l) => l.text.length > 25).map((l) => l.fh)) || median(allLines.map((l) => l.fh)) || 11;
  if (!allLines.length) {
    return {
      fields: [],
      bodySize: 11,
      note: 'No text layer found in this document (maybe a scan or photo). Use “Draw region” to mark where each answer goes.',
    };
  }

  const isHF = (pg: DocPage, l: TextLine) => l.baseline < 40 || l.baseline > pg.height - 54;
  const isFiller = (l: TextLine) => RE_FILLER.test(l.text);

  /* ---------- 1. top-level questions ---------- */
  const kw: Cand[] = [];
  const num: Cand[] = [];
  pages.forEach((pg, p) =>
    pg.lines.forEach((line, i) => {
      if (isHF(pg, line)) return;
      let m = RE_KEYWORD.exec(line.text);
      if (m) kw.push({ num: +m[1], p, i, line });
      m = RE_NUM.exec(line.text);
      if (m) num.push({ num: +m[1], p, i, line });
    }),
  );
  const chainKw = bestChain(kw, 3);
  const chainNum = bestChain(num, 3);
  let top: Cand[] = [];
  let kind: 'kw' | 'num' = 'num';
  if (chainKw.length >= 1 && chainKw.length >= chainNum.length) {
    top = chainKw;
    kind = 'kw';
  } else if (chainNum.length >= 2) {
    top = chainNum;
  }
  if (!top.length) {
    return {
      fields: [],
      bodySize,
      note: 'Could not find numbered questions automatically. Use “Draw region” to mark where each answer goes.',
    };
  }

  /* ---------- 2. sub-parts ---------- */
  const anchors: Anchor[] = [];
  top.forEach((t, k) => {
    const next = top[k + 1];
    const parent: Anchor = {
      id: String(t.num),
      label: kind === 'kw' ? `Question ${t.num}` : `Q${t.num}`,
      p: t.p,
      i: t.i,
      line: t.line,
      level: 1,
    };
    anchors.push(parent);
    // collect lines between this question and the next
    const subs: Cand[] = [];
    for (let p = t.p; p <= (next ? next.p : pages.length - 1); p++) {
      const pg = pages[p];
      const from = p === t.p ? t.i + 1 : 0;
      const to = next && p === next.p ? next.i - 1 : pg.lines.length - 1;
      for (let i = from; i <= to; i++) {
        const l = pg.lines[i];
        if (isHF(pg, l)) continue;
        const m = RE_SUBPART.exec(l.text);
        if (m) subs.push({ num: m[1].charCodeAt(0) - 96, p, i, line: l });
      }
    }
    const chain = bestChain(subs, 1);
    if (chain.length >= 2) {
      parent.hasParts = true;
      for (const c of chain) {
        const letter = String.fromCharCode(96 + c.num);
        anchors.push({
          id: `${t.num}${letter}`,
          label: `${t.num}(${letter})`,
          p: c.p,
          i: c.i,
          line: c.line,
          level: 2,
          parent: parent.id,
        });
      }
    }
  });

  /* ---------- page metrics ---------- */
  const docLeft = quantile(allLines.map((l) => l.x0), 0.2);
  const metrics = pages.map((pg) => {
    const ls = pg.lines.filter((l) => !isHF(pg, l));
    const left = ls.length >= 4 ? quantile(ls.map((l) => l.x0), 0.2) : docLeft;
    let right = ls.length >= 4 ? quantile(ls.map((l) => l.x1), 0.92) : pg.width - docLeft;
    if (right < left + pg.width * 0.4) right = pg.width - left;
    right = Math.min(right, pg.width - 20);
    const footers = pg.lines.filter((l) => l.baseline > pg.height - 54);
    const footerTop = footers.length ? Math.min(...footers.map((l) => l.top)) - 6 : pg.height - 36;
    const headers = pg.lines.filter((l) => l.baseline < 40);
    const headerBottom = headers.length ? Math.max(...headers.map((l) => l.bottom)) + 6 : 36;
    return { left, right, footerTop, headerBottom };
  });

  /* ---------- question text (for the AI) ---------- */
  const questionText = (a: Anchor, next: Anchor | undefined) => {
    const out: string[] = [];
    const lastPage = next ? next.p : a.p;
    for (let p = a.p; p <= lastPage; p++) {
      const pg = pages[p];
      const from = p === a.p ? a.i : 0;
      const to = next && p === next.p ? next.i - 1 : pg.lines.length - 1;
      for (let i = from; i <= to; i++) {
        const l = pg.lines[i];
        if (!isHF(pg, l) && !isFiller(l)) out.push(l.text);
      }
    }
    return out.join('\n').slice(0, 1500);
  };
  const ownText = new Map<string, string>();
  anchors.forEach((a, k) => ownText.set(a.id, questionText(a, anchors[k + 1])));

  /* ---------- 3. answer space per question ---------- */
  const minH = bodySize * 1.5;
  const fields: Field[] = [];
  anchors.forEach((a, k) => {
    if (a.hasParts) return; // the answers live under the sub-parts
    const next = anchors[k + 1];
    const lastPage = next ? next.p : pages.length - 1;
    const rects: PageRect[] = [];
    for (let p = a.p; p <= lastPage; p++) {
      const pg = pages[p];
      const m = metrics[p];
      const from = p === a.p ? a.i : 0;
      const to = next && p === next.p ? next.i - 1 : pg.lines.length - 1;
      const content: TextLine[] = [];
      for (let i = from; i <= to; i++) {
        const l = pg.lines[i];
        if (!isHF(pg, l) && !isFiller(l)) content.push(l);
      }
      // for the last question, only continue onto following pages that are empty
      if (!next && p > a.p && content.length) break;
      const x = a.level === 2 ? a.line.x0 : m.left;
      const right = m.right;
      const yEnd = next && p === next.p ? next.line.top - bodySize * 0.45 : m.footerTop;
      const lastLine = content.length ? content.reduce((b, l) => (l.bottom > b.bottom ? l : b)) : null;
      const yStart = lastLine ? lastLine.bottom + bodySize * 0.45 : m.headerBottom;

      // "Answer:" label directly above the space -> start writing right after it
      if (lastLine && p >= a.p && RE_ANSWER_LABEL.test(lastLine.text) && lastLine !== a.line) {
        rects.push({
          page: p,
          x: lastLine.x1 + 6,
          y: lastLine.baseline - bodySize * 1.2,
          w: Math.max(40, right - lastLine.x1 - 6),
          h: bodySize * 1.7,
          firstBaseline: lastLine.baseline,
        });
      }
      const h = yEnd - yStart;
      // spill-over areas on later pages must be sizeable, otherwise it is just a page margin
      const need = p === a.p ? minH : bodySize * 4;
      if (h >= need) rects.push({ page: p, x, y: yStart, w: Math.max(60, right - x), h });
    }
    const text = a.parent ? `${ownText.get(a.parent) ?? ''}\n${ownText.get(a.id) ?? ''}`.trim() : (ownText.get(a.id) ?? '');
    fields.push({ id: a.id, label: a.label, snippet: a.line.text.slice(0, 80), text, rects });
  });

  const withParts = anchors.filter((a) => a.hasParts).length;
  return {
    fields,
    bodySize,
    note: `Found ${top.length} question${top.length === 1 ? '' : 's'}${
      withParts ? ` (some with sub-parts)` : ''
    }. Check the blue boxes on the pages: drag them to adjust, or draw new ones.`,
  };
}

/* ------------------------------------------------------------------ */
/* answer text parsing                                                 */
/* ------------------------------------------------------------------ */

const RE_ANS_TOP =
  /^\s*(?:(?:question|problem|exercise|answer|ans|prob|task|q)\s*\.?\s*#?\s*)?\(?(\d{1,3})\s*([a-z])?\s*[.):\-–](?=\s|$)\s*(.*)$/i;
const RE_ANS_SUB = /^\s*\(?([a-h])[.)](?=\s|$)\s*(.*)$/i;

/**
 * Split a pasted block like
 *   1. first answer
 *   2. second answer (a) ... (b) ...
 * into { "1": "...", "2": "...", "2a": ... }
 */
export function parseAnswerBlob(text: string) {
  const answers: Record<string, string> = {};
  const order: string[] = [];
  let cur: string | null = null;
  let curNum: string | null = null;
  const preamble: string[] = [];
  const add = (id: string, s: string) => {
    if (!(id in answers)) {
      answers[id] = '';
      order.push(id);
    }
    answers[id] = answers[id] ? answers[id] + '\n' + s : s;
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    let m = RE_ANS_TOP.exec(raw);
    if (m) {
      curNum = String(+m[1]);
      cur = curNum + (m[2] ? m[2].toLowerCase() : '');
      add(cur, m[3]);
      continue;
    }
    m = curNum ? RE_ANS_SUB.exec(raw) : null;
    if (m && curNum) {
      cur = curNum + m[1].toLowerCase();
      add(cur, m[2]);
      continue;
    }
    if (cur) add(cur, raw);
    else if (raw.trim()) preamble.push(raw);
  }
  for (const k of Object.keys(answers)) answers[k] = answers[k].replace(/^\n+|\s+$/g, '');
  return { answers, order, preamble: preamble.join('\n') };
}
