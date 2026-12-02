import type { PageRect } from './handwriting';

export type PaperKind = 'blank' | 'lined' | 'grid' | 'dots';

export interface Paper {
  kind: PaperKind;
  size: 'a4' | 'letter';
  color: string;
  /** ruling / grid spacing in pt */
  spacing: number;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  /** red margin line on lined paper */
  marginLine: boolean;
}

export const PAGE_SIZES = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
};

export const defaultPaper: Paper = {
  kind: 'lined',
  size: 'a4',
  color: '#fffdf8',
  spacing: 26,
  marginTop: 56,
  marginBottom: 48,
  marginLeft: 72,
  marginRight: 44,
  marginLine: true,
};

export function paperDims(p: Paper) {
  return PAGE_SIZES[p.size];
}

/** The writable rectangle of each blank page. Height snaps to a whole number of ruled lines. */
export function blankRects(p: Paper, pages: number, dims?: { w: number; h: number }, firstPage = 0): PageRect[] {
  const { w, h } = dims ?? paperDims(p);
  const innerH = h - p.marginTop - p.marginBottom;
  const rows = p.kind === 'blank' ? innerH : Math.floor(innerH / p.spacing) * p.spacing;
  return Array.from({ length: pages }, (_, k) => ({
    page: firstPage + k,
    x: p.marginLeft,
    y: p.marginTop,
    w: w - p.marginLeft - p.marginRight,
    h: rows,
  }));
}

/** Paint the paper itself (colour + rulings). Context must be scaled to points. */
export function drawPaper(ctx: CanvasRenderingContext2D, p: Paper, dims?: { w: number; h: number }) {
  const { w, h } = dims ?? paperDims(p);
  ctx.save();
  ctx.fillStyle = p.color;
  ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 0.6;
  if (p.kind === 'lined') {
    ctx.strokeStyle = '#9db8d8';
    ctx.beginPath();
    for (let y = p.marginTop + p.spacing; y < h - p.marginBottom + p.spacing * 0.5; y += p.spacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    if (p.marginLine) {
      ctx.strokeStyle = '#e59a9a';
      ctx.beginPath();
      ctx.moveTo(p.marginLeft - 10, 0);
      ctx.lineTo(p.marginLeft - 10, h);
      ctx.stroke();
    }
  } else if (p.kind === 'grid') {
    ctx.strokeStyle = '#c3d3e6';
    ctx.beginPath();
    for (let y = p.marginTop; y <= h; y += p.spacing / 2) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    for (let x = p.marginLeft; x <= w; x += p.spacing / 2) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let x = p.marginLeft - p.spacing / 2; x >= 0; x -= p.spacing / 2) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    ctx.stroke();
  } else if (p.kind === 'dots') {
    ctx.fillStyle = '#aab6c4';
    for (let y = p.marginTop; y <= h; y += p.spacing / 2) {
      for (let x = p.marginLeft; x <= w; x += p.spacing / 2) {
        ctx.beginPath();
        ctx.arc(x, y, 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}
