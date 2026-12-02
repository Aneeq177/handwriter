import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** One visual line of text on a page (points, origin top-left). */
export interface TextLine {
  text: string;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  baseline: number;
  /** font height in pt */
  fh: number;
}

export interface DocPage {
  width: number;
  height: number;
  rotation: number;
  lines: TextLine[];
}

export interface SourceDoc {
  kind: 'pdf' | 'image';
  name: string;
  pages: DocPage[];
  /** original file bytes (PDF only) so we can write ink on top of the untouched original */
  bytes?: Uint8Array;
  /** render the page background into `canvas` at `pxPerPt` pixels per point */
  renderBg(pageIndex: number, canvas: HTMLCanvasElement, pxPerPt: number): Promise<void>;
  destroy(): void;
}

/* ------------------------------------------------------------------ */

interface RawItem {
  str: string;
  x: number;
  x1: number;
  baseline: number;
  fh: number;
}

function groupLines(items: RawItem[]): TextLine[] {
  items.sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const groups: RawItem[][] = [];
  let ref = { baseline: -1e9, fh: 0 };
  for (const it of items) {
    if (groups.length && Math.abs(it.baseline - ref.baseline) <= 0.45 * Math.max(ref.fh, it.fh)) {
      groups[groups.length - 1].push(it);
      if (it.fh > ref.fh) ref = { baseline: it.baseline, fh: it.fh };
    } else {
      groups.push([it]);
      ref = { baseline: it.baseline, fh: it.fh };
    }
  }
  const lines: TextLine[] = [];
  for (const g of groups) {
    g.sort((a, b) => a.x - b.x);
    let text = '';
    let prev: RawItem | null = null;
    for (const it of g) {
      if (prev) {
        const gap = it.x - prev.x1;
        if (gap > 0.15 * it.fh && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
      }
      text += it.str;
      prev = it;
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const big = g.reduce((m, i) => (i.fh > m.fh ? i : m), g[0]);
    lines.push({
      text,
      x0: Math.min(...g.map((i) => i.x)),
      x1: Math.max(...g.map((i) => i.x1)),
      baseline: big.baseline,
      fh: big.fh,
      top: big.baseline - big.fh * 0.82,
      bottom: big.baseline + big.fh * 0.22,
    });
  }
  return lines.sort((a, b) => a.baseline - b.baseline);
}

export async function loadPdf(file: File): Promise<SourceDoc> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const pdf = await task.promise;
  const pages: DocPage[] = [];
  const pdfPages: pdfjs.PDFPageProxy[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    pdfPages.push(page);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const raw: RawItem[] = [];
    for (const it of tc.items) {
      if (!('str' in it) || !it.str || !it.str.trim()) continue;
      const tx = pdfjs.Util.transform(vp.transform, it.transform);
      const fh = Math.hypot(tx[2], tx[3]);
      // skip rotated / vertical text and degenerate boxes
      if (fh < 1 || Math.abs(tx[1]) > Math.abs(tx[0]) * 0.5) continue;
      raw.push({ str: it.str, x: tx[4], x1: tx[4] + it.width * vp.scale, baseline: tx[5], fh });
    }
    pages.push({ width: vp.width, height: vp.height, rotation: page.rotate % 360, lines: groupLines(raw) });
  }
  return {
    kind: 'pdf',
    name: file.name,
    pages,
    bytes,
    async renderBg(pageIndex, canvas, pxPerPt) {
      const page = pdfPages[pageIndex];
      const vp = page.getViewport({ scale: pxPerPt });
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    },
    destroy() {
      void task.destroy();
    },
  };
}

export async function loadImage(file: File): Promise<SourceDoc> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  const width = 612;
  const height = (612 * img.naturalHeight) / img.naturalWidth;
  return {
    kind: 'image',
    name: file.name,
    pages: [{ width, height, rotation: 0, lines: [] }],
    async renderBg(_i, canvas, pxPerPt) {
      canvas.width = Math.ceil(width * pxPerPt);
      canvas.height = Math.ceil(height * pxPerPt);
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    },
    destroy() {
      URL.revokeObjectURL(url);
    },
  };
}
