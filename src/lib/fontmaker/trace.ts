/**
 * Turns the ink masks into vector outlines (marching squares on a lightly blurred mask)
 * and packs them into an OpenType font.
 */
import { Font, Glyph, Path } from 'opentype.js';
import { CELL_H, CELL_W, SCALE, type Cell } from './extract';
import { WRITE } from './template';

type Pt = [number, number];

function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(Math.max(x, 0), w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / k;
      acc += src[y * w + Math.min(x + r + 1, w - 1)] - src[y * w + Math.max(x - r, 0)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(Math.max(y, 0), h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / k;
      acc += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x];
    }
  }
  return out;
}

/** Closed contours around the ink, inside on the left when drawn on screen (y down). */
export function traceMask(mask: Uint8Array, w: number, h: number): Pt[][] {
  const PAD = 3;
  const FW = w + 2 * PAD;
  const FH = h + 2 * PAD;
  let f = new Float32Array(FW * FH);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) f[(y + PAD) * FW + x + PAD] = 1;
  f = boxBlur(boxBlur(f, FW, FH, 1), FW, FH, 1);

  const next = new Map<number, number>();
  const hid = (x: number, y: number) => (y * FW + x) * 2;
  const vid = (x: number, y: number) => (y * FW + x) * 2 + 1;
  for (let y = 0; y < FH - 1; y++) {
    for (let x = 0; x < FW - 1; x++) {
      const a = f[y * FW + x];
      const b = f[y * FW + x + 1];
      const c = f[(y + 1) * FW + x + 1];
      const d = f[(y + 1) * FW + x];
      const tl = a >= 0.5 ? 1 : 0;
      const tr = b >= 0.5 ? 1 : 0;
      const br = c >= 0.5 ? 1 : 0;
      const bl = d >= 0.5 ? 1 : 0;
      const idx = tl * 8 + tr * 4 + br * 2 + bl;
      if (idx === 0 || idx === 15) continue;
      const T = hid(x, y);
      const B = hid(x, y + 1);
      const L = vid(x, y);
      const R = vid(x + 1, y);
      const seg = (p: number, q: number) => next.set(p, q);
      switch (idx) {
        case 1: seg(B, L); break;
        case 2: seg(R, B); break;
        case 3: seg(R, L); break;
        case 4: seg(T, R); break;
        case 5:
          if ((a + b + c + d) / 4 >= 0.5) { seg(T, L); seg(B, R); } else { seg(B, L); seg(T, R); }
          break;
        case 6: seg(T, B); break;
        case 7: seg(T, L); break;
        case 8: seg(L, T); break;
        case 9: seg(B, T); break;
        case 10:
          if ((a + b + c + d) / 4 >= 0.5) { seg(R, T); seg(L, B); } else { seg(L, T); seg(R, B); }
          break;
        case 11: seg(R, T); break;
        case 12: seg(L, R); break;
        case 13: seg(B, R); break;
        case 14: seg(L, B); break;
      }
    }
  }

  const point = (id: number): Pt => {
    const e = id >> 1;
    const x = e % FW;
    const y = (e - x) / FW;
    if ((id & 1) === 0) {
      const f0 = f[e];
      const f1 = f[e + 1];
      return [x + (0.5 - f0) / (f1 - f0) - PAD + 0.5, y - PAD + 0.5];
    }
    const f0 = f[e];
    const f1 = f[e + FW];
    return [x - PAD + 0.5, y + (0.5 - f0) / (f1 - f0) - PAD + 0.5];
  };

  const loops: Pt[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ids: number[] = [];
    let cur: number | undefined = start;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      ids.push(cur);
      cur = next.get(cur);
    }
    if (cur === start && ids.length >= 4) loops.push(ids.map(point));
  }
  return loops;
}

/* ---- Ramer-Douglas-Peucker for closed loops ---- */
function rdp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, ay] = pts[s];
    const [bx, by] = pts[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let md = 0;
    let mi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > md) {
        md = d;
        mi = i;
      }
    }
    if (md > eps && mi > 0) {
      keep[mi] = 1;
      stack.push([s, mi], [mi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function simplifyLoop(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 8) return pts;
  let far = 0;
  let fd = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = rdp(pts.slice(0, far + 1), eps);
  const b = rdp([...pts.slice(far), pts[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/* ------------------------------------------------------------------ */

export const UNITS_PER_EM = 1000;
/** x-height of the finished font in font units (the template's dashed line maps to this) */
export const X_HEIGHT_UNITS = 500;

export function buildFont(cells: Cell[], family: string): ArrayBuffer {
  const k = X_HEIGHT_UNITS / ((WRITE.baseline - WRITE.xheight) * SCALE);
  const baselinePx = WRITE.baseline * SCALE;
  const LSB = 40;
  const glyphs: Glyph[] = [
    new Glyph({ name: '.notdef', advanceWidth: 500, path: new Path() }),
    new Glyph({ name: 'space', unicode: 32, advanceWidth: 280, path: new Path() }),
  ];
  for (const cell of cells) {
    if (!cell.mask) continue;
    const loops = traceMask(cell.mask, CELL_W, CELL_H)
      .map((l) => simplifyLoop(l, 0.7))
      .filter((l) => l.length >= 3);
    if (!loops.length) continue;
    let minx = Infinity;
    let maxx = -Infinity;
    for (const l of loops) for (const [x] of l) {
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
    }
    const path = new Path();
    for (const l of loops) {
      l.forEach(([x, y], i) => {
        const X = Math.round((x - minx) * k + LSB);
        const Y = Math.round((baselinePx - y) * k);
        if (i === 0) path.moveTo(X, Y);
        else path.lineTo(X, Y);
      });
      path.close();
    }
    const cp = cell.char.codePointAt(0)!;
    glyphs.push(
      new Glyph({
        name: 'uni' + cp.toString(16).toUpperCase().padStart(4, '0'),
        unicode: cp,
        advanceWidth: Math.round((maxx - minx) * k + 2 * LSB),
        path,
      }),
    );
  }
  const font = new Font({
    familyName: family,
    styleName: 'Regular',
    unitsPerEm: UNITS_PER_EM,
    ascender: 900,
    descender: -400,
    glyphs,
  });
  return font.toArrayBuffer();
}
