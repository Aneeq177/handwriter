/**
 * Reads a filled-in handwriting template (PDF, scan or photo) and cuts out one ink mask per character.
 *
 *  1. every page becomes a greyscale bitmap
 *  2. the four black corner squares are located and used to compute a perspective transform
 *     (so slightly rotated / skewed scans and photos still line up with the template)
 *  3. each character's writing box is resampled into an upright 4 px/pt bitmap and thresholded
 */
import { loadPdf } from '../sourceDoc';
import { CHARS, MARKS, PAGE, PAGE2_MARK, PAGES, PER_PAGE, WRITE, writeOrigin } from './template';

export const SCALE = 4; // px per pt in extracted cells
export const CELL_W = Math.round(WRITE.w * SCALE);
export const CELL_H = Math.round(WRITE.h * SCALE);

export interface SamplePage {
  gray: Uint8ClampedArray;
  w: number;
  h: number;
  work: { gray: Uint8ClampedArray; w: number; h: number; scale: number };
  label: string;
}

export interface Registration {
  /** template pt -> source px, 3x3 row-major homography */
  H: number[];
  /** which template page this is (0-based) */
  pageIndex: number;
  /** false when the corner squares were not found and the whole image was assumed to be the page */
  aligned: boolean;
}

export interface Cell {
  index: number;
  char: string;
  /** CELL_W x CELL_H, 1 = ink. null when the box is empty */
  mask: Uint8Array | null;
}

/* ------------------------------------------------------------------ */
/* loading                                                             */
/* ------------------------------------------------------------------ */

function toGray(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const g = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return g;
}

function pageFromCanvas(c: HTMLCanvasElement, label: string): SamplePage {
  const scale = Math.min(1, 1400 / Math.max(c.width, c.height));
  const wc = document.createElement('canvas');
  wc.width = Math.max(1, Math.round(c.width * scale));
  wc.height = Math.max(1, Math.round(c.height * scale));
  const wctx = wc.getContext('2d')!;
  wctx.imageSmoothingQuality = 'high';
  wctx.drawImage(c, 0, 0, wc.width, wc.height);
  return {
    gray: toGray(c),
    w: c.width,
    h: c.height,
    work: { gray: toGray(wc), w: wc.width, h: wc.height, scale },
    label,
  };
}

export async function loadSamplePages(files: File[]): Promise<SamplePage[]> {
  const pages: SamplePage[] = [];
  for (const file of files) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const doc = await loadPdf(file);
      try {
        for (let i = 0; i < doc.pages.length; i++) {
          const pg = doc.pages[i];
          const s = Math.min(SCALE, 4200 / Math.max(pg.width, pg.height));
          const c = document.createElement('canvas');
          await doc.renderBg(i, c, s);
          pages.push(pageFromCanvas(c, `${file.name} p${i + 1}`));
        }
      } finally {
        doc.destroy();
      }
    } else {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const k = Math.min(1, 4200 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      pages.push(pageFromCanvas(c, file.name));
    }
  }
  return pages;
}

/* ------------------------------------------------------------------ */
/* connected components                                                */
/* ------------------------------------------------------------------ */

export interface Comp {
  id: number;
  area: number;
  minx: number;
  maxx: number;
  miny: number;
  maxy: number;
  sx: number;
  sy: number;
}

export function labelComponents(mask: Uint8Array, w: number, h: number) {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const comps: Comp[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    const id = comps.length + 1;
    const c: Comp = { id, area: 0, minx: w, maxx: 0, miny: h, maxy: 0, sx: 0, sy: 0 };
    let sp = 0;
    stack[sp++] = start;
    label[start] = id;
    while (sp) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p - x) / w;
      c.area++;
      c.sx += x;
      c.sy += y;
      if (x < c.minx) c.minx = x;
      if (x > c.maxx) c.maxx = x;
      if (y < c.miny) c.miny = y;
      if (y > c.maxy) c.maxy = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && !label[q]) {
            label[q] = id;
            stack[sp++] = q;
          }
        }
      }
    }
    comps.push(c);
  }
  return { label, comps };
}

function otsu(gray: Uint8ClampedArray) {
  const hist = new Float64Array(256);
  for (const v of gray) hist[v]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr;
}

/* ------------------------------------------------------------------ */
/* registration (corner squares -> homography)                         */
/* ------------------------------------------------------------------ */

function solveHomography(src: [number, number][], dst: [number, number][]): number[] {
  // unknowns h0..h7, h8 = 1
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c];
    for (let k = c; k < 9; k++) A[c][k] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((r) => r[8]), 1];
}

function applyH(H: number[], u: number, v: number): [number, number] {
  const w = H[6] * u + H[7] * v + H[8];
  return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
}

function findCornerMarks(page: SamplePage): [number, number][] | null {
  const { gray, w, h, scale } = page.work;
  const thr = otsu(gray);
  const rx = Math.round(w * 0.3);
  const ry = Math.round(h * 0.3);
  const regions: [number, number, number, number, number, number][] = [
    [0, 0, rx, ry, 0, 0],
    [w - rx, 0, w, ry, w, 0],
    [w - rx, h - ry, w, h, w, h],
    [0, h - ry, rx, h, 0, h],
  ];
  const out: [number, number][] = [];
  for (const [x0, y0, x1, y1, cx, cy] of regions) {
    const rw = x1 - x0;
    const rh = y1 - y0;
    const m = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) m[y * rw + x] = gray[(y0 + y) * w + x0 + x] < thr ? 1 : 0;
    const { comps } = labelComponents(m, rw, rh);
    let best: { d: number; x: number; y: number } | null = null;
    for (const c of comps) {
      const bw = c.maxx - c.minx + 1;
      const bh = c.maxy - c.miny + 1;
      const side = (bw + bh) / 2;
      if (side < w * 0.008 || side > w * 0.07) continue;
      if (bw / bh < 0.6 || bw / bh > 1.6) continue;
      if (c.area / (bw * bh) < 0.7) continue;
      const mx = x0 + c.sx / c.area;
      const my = y0 + c.sy / c.area;
      const d = Math.hypot(mx - cx, my - cy);
      if (!best || d < best.d) best = { d, x: mx, y: my };
    }
    if (!best) return null;
    out.push([best.x / scale, best.y / scale]);
  }
  return out;
}

function sampleBilinear(g: Uint8ClampedArray, w: number, h: number, x: number, y: number) {
  x = Math.min(Math.max(x - 0.5, 0), w - 1.001);
  y = Math.min(Math.max(y - 0.5, 0), h - 1.001);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * w + x0;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
}

export function register(page: SamplePage, fallbackIndex: number): Registration {
  const marks = findCornerMarks(page);
  if (marks) {
    const H = solveHomography(MARKS, marks);
    // page 2 carries an extra square at the top centre
    let sum = 0;
    let n = 0;
    const r = PAGE2_MARK.size / 2 - 2;
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        const [x, y] = applyH(H, PAGE2_MARK.x + dx, PAGE2_MARK.y + dy);
        sum += sampleBilinear(page.gray, page.w, page.h, x, y);
        n++;
      }
    }
    return { H, pageIndex: sum / n < 110 ? 1 : 0, aligned: true };
  }
  const H = solveHomography(
    [[0, 0], [PAGE.w, 0], [PAGE.w, PAGE.h], [0, PAGE.h]],
    [[0, 0], [page.w, 0], [page.w, page.h], [0, page.h]],
  );
  return { H, pageIndex: Math.min(fallbackIndex, PAGES - 1), aligned: false };
}

/* ------------------------------------------------------------------ */
/* cell extraction                                                     */
/* ------------------------------------------------------------------ */

/**
 * @param sensitivity ink = darker than (local paper brightness x sensitivity). 0.45 .. 0.8
 */
export function extractCells(page: SamplePage, reg: Registration, sensitivity: number): Cell[] {
  const cells: Cell[] = [];
  const first = reg.pageIndex * PER_PAGE;
  const last = Math.min(CHARS.length, first + PER_PAGE);
  const gs = new Float32Array(CELL_W * CELL_H);
  for (let idx = first; idx < last; idx++) {
    const o = writeOrigin(idx);
    for (let j = 0; j < CELL_H; j++) {
      for (let i = 0; i < CELL_W; i++) {
        const [x, y] = applyH(reg.H, o.x + (i + 0.5) / SCALE, o.y + (j + 0.5) / SCALE);
        gs[j * CELL_W + i] = sampleBilinear(page.gray, page.w, page.h, x, y);
      }
    }
    const sub: number[] = [];
    for (let k = 0; k < gs.length; k += 5) sub.push(gs[k]);
    sub.sort((a, b) => a - b);
    const paper = sub[Math.floor(sub.length * 0.75)];
    const thr = paper * sensitivity;
    const mask = new Uint8Array(CELL_W * CELL_H);
    for (let k = 0; k < gs.length; k++) mask[k] = gs[k] < thr ? 1 : 0;

    const { label, comps } = labelComponents(mask, CELL_W, CELL_H);
    const drop = new Set<number>();
    for (const c of comps) {
      const bw = c.maxx - c.minx + 1;
      const bh = c.maxy - c.miny + 1;
      if (c.area < 14) drop.add(c.id); // specks
      // long thin things hugging the box (cell borders, guide lines)
      else if ((bw > CELL_W * 0.7 && bh < CELL_H * 0.09) || (bh > CELL_H * 0.7 && bw < CELL_W * 0.09)) drop.add(c.id);
    }
    let ink = 0;
    for (let k = 0; k < mask.length; k++) {
      if (mask[k] && drop.has(label[k])) mask[k] = 0;
      else if (mask[k]) ink++;
    }
    cells.push({ index: idx, char: CHARS[idx], mask: ink > 20 ? mask : null });
  }
  return cells;
}
