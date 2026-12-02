/**
 * Handwriting engine.
 *
 * Takes plain text (with a tiny bit of optional math markup), lays it out into one or
 * more rectangles on one or more pages, and perturbs every glyph a little (baseline
 * drift, rotation, size, spacing) so the result looks written by hand instead of typed.
 *
 * All coordinates are in PDF points (1/72 in) with the origin at the top-left of the page.
 */
import { normalizeMath } from './mathText';
import { strokeOf, strokePath, STROKES } from './strokes';
import { customAdv, customGlyph, customPath, pickVariant } from './customSymbols';

export interface Style {
  family: string;
  /** font size in pt */
  size: number;
  /** distance between baselines in pt */
  lineHeight: number;
  color: string;
  /** 0 = perfectly typed, 1 = normal human wobble, 1.5+ = messy */
  jitter: number;
  /** extra slant in degrees (positive leans right) */
  slant: number;
  /** extra letter spacing in em */
  letterSpacing: number;
  /** word gap multiplier */
  wordSpacing: number;
  /** extra pen thickness, 0..1 */
  boldness: number;
  /** enable maths / science markup: _{sub} ^{sup} \frac \sqrt \vec \U underline \E, LaTeX-style names, symbols */
  mathMarkup: boolean;
  /** with mathMarkup: write H2O as H₂O (default on) */
  chem?: boolean;
  /** with mathMarkup: stack plain number fractions like 1/2 (default on) */
  fracs?: boolean;
}

export interface PageRect {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** absolute baseline of the first line, overrides the default (used to continue after an "Answer:" label) */
  firstBaseline?: number;
}

export interface Glyph {
  ch: string;
  page: number;
  /** left edge of the glyph box */
  x: number;
  /** baseline */
  y: number;
  w: number;
  size: number;
  rot: number;
  alpha: number;
  /** position in the layout's glyph sequence; stable while the text stays the same (used for erasing) */
  idx: number;
  /** word number (each word is confined to one line) */
  word: number;
  /** which of the user's own hand-drawn samples of this symbol is used (absent for fonts and built-in symbols) */
  v?: number;
}

/** a line-like decoration: underline, fraction bar, radical roof, bar / vector arrow / hat accent */
export interface Underline {
  page: number;
  x0: number;
  x1: number;
  /** baseline of the text the decoration belongs to */
  y: number;
  size: number;
  kind: 'ul' | 'frac' | 'rad' | 'bar' | 'vec' | 'hat';
  /** first / last word number the decoration covers */
  w0: number;
  w1: number;
}

export interface LayoutResult {
  glyphs: Glyph[];
  underlines: Underline[];
  /** text did not fit into the supplied rectangles */
  overflow: boolean;
  /** 1 = full size, <1 = shrunk by auto-fit */
  scale: number;
  /** pages (indices) that received ink */
  pages: number[];
}

export interface LayoutOptions {
  seed: number;
  /** baselines sit on ruled lines: first baseline = rect.y + lineHeight, empty lines keep full height */
  ruled?: boolean;
  autoFit?: boolean;
  minScale?: number;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed: number) {
  const u = mulberry32(seed);
  return {
    u,
    /** approx. standard normal */
    g: () => {
      const a = u() || 1e-9;
      const b = u();
      return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
    },
  };
}

export function fontStack(family: string) {
  return `"${family}", "Segoe Script", "Bradley Hand", "Comic Sans MS", cursive`;
}

export async function ensureFont(family: string) {
  try {
    await Promise.all([
      document.fonts.load(`32px "${family}"`),
      document.fonts.load(`32px "${family}"`, 'Aa∑≤'),
    ]);
  } catch {
    /* ignore – we fall back to the generic cursive stack */
  }
}

/* ---- measuring ---- */

let mctx: CanvasRenderingContext2D | null = null;
let widthCache = new Map<string, number>();
export function resetMeasureCache() {
  widthCache = new Map();
}
function measure(family: string, ch: string) {
  const key = family + '\u0000' + ch;
  let w = widthCache.get(key);
  if (w === undefined) {
    if (!mctx) mctx = document.createElement('canvas').getContext('2d')!;
    mctx.font = `100px ${fontStack(family)}`;
    w = mctx.measureText(ch).width / 100;
    widthCache.set(key, w);
  }
  return w;
}

/* ------------------------------------------------------------------ */
/* markup                                                              */
/* ------------------------------------------------------------------ */

type Level = -1 | 0 | 1;
type OverKind = 'rad' | 'bar' | 'vec' | 'hat';

interface Tok {
  ch: string;
  level: Level;
  ul: boolean;
  /** accent / radical roof drawn above a run of tokens that share the same id */
  over?: { kind: OverKind; id: number };
  /** stacked fraction (ch is empty) */
  frac?: { num: Tok[]; den: Tok[] };
}

interface Ctx {
  level: Level;
  ul: boolean;
  over?: { kind: OverKind; id: number };
  /** inside a fraction / script: nested \frac becomes a/b */
  flat: boolean;
}

let overId = 0;

/** `{...}` group starting at (or after spaces from) `i`, with nesting */
function group(src: string, i: number): { text: string; end: number } | null {
  let j = i;
  while (src[j] === ' ') j++;
  if (src[j] !== '{') return null;
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}' && --depth === 0) return { text: src.slice(j + 1, k), end: k + 1 };
  }
  return null;
}

function parseInline(src: string, ctx: Ctx): Tok[] {
  const out: Tok[] = [];
  let ul = ctx.ul;
  const tok = (ch: string, level: Level = ctx.level, over = ctx.over): Tok => ({ ch, level, ul, over });
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      if (n === 'U' || n === 'E') {
        ul = n === 'U';
        i += 2;
        continue;
      }
      const m = /^\\(frac|sqrt|vec|bar|hat)(?![A-Za-z])/.exec(src.slice(i, i + 8));
      if (m) {
        const cmd = m[1];
        let j = i + m[0].length;
        if (cmd === 'frac') {
          const a = group(src, j);
          const b = a && group(src, a.end);
          if (a && b) {
            const inner: Ctx = { level: 0, ul: false, flat: true };
            if (ctx.flat) {
              out.push(...parseInline(a.text, { ...ctx, ul }), tok('/'), ...parseInline(b.text, { ...ctx, ul }));
            } else {
              out.push({ ...tok(''), frac: { num: parseInline(a.text, inner), den: parseInline(b.text, inner) } });
            }
            i = b.end;
            continue;
          }
        } else if (cmd === 'sqrt') {
          let idx = '';
          if (src[j] === '[') {
            const e = src.indexOf(']', j);
            if (e > 0) {
              idx = src.slice(j + 1, e);
              j = e + 1;
            }
          }
          const g = group(src, j);
          if (g) {
            for (const ch of idx) out.push(tok(ch, 1));
            out.push(tok('√'));
            const over = { kind: 'rad' as const, id: ++overId };
            out.push(...parseInline(g.text, { ...ctx, ul, over, flat: ctx.flat }));
            i = g.end;
            continue;
          }
        } else {
          const over = { kind: cmd as OverKind, id: ++overId };
          const g = group(src, j);
          if (g) {
            out.push(...parseInline(g.text, { ...ctx, ul, over, flat: ctx.flat }));
            i = g.end;
            continue;
          }
          let k = j;
          while (src[k] === ' ') k++;
          if (k < src.length && src[k] !== '\\') {
            const cp = String.fromCodePoint(src.codePointAt(k)!);
            out.push(tok(cp, ctx.level, over));
            i = k + cp.length;
            continue;
          }
        }
      }
    }
    if (c === '_' || c === '^') {
      const level: Level = c === '_' ? -1 : 1;
      const g = src[i + 1] === '{' ? group(src, i + 1) : null;
      if (g) {
        out.push(...parseInline(g.text, { level, ul, over: ctx.over, flat: true }));
        i = g.end;
        continue;
      }
      const d = /^\d+/.exec(src.slice(i + 1));
      if (d) {
        for (const ch of d[0]) out.push(tok(ch, level));
        i += 1 + d[0].length;
        continue;
      }
    }
    // iterate by code point so emoji / astral chars stay intact
    const cp = String.fromCodePoint(src.codePointAt(i)!);
    out.push(tok(cp));
    i += cp.length;
  }
  return out;
}

export function parseMarkup(text: string, math: boolean): Tok[][] {
  const src = text.replace(/\r/g, '').replace(/\t/g, '    ');
  return src.split('\n').map((line) =>
    math
      ? parseInline(line, { level: 0, ul: false, flat: false })
      : Array.from(line).map((ch) => ({ ch, level: 0 as Level, ul: false })),
  );
}

/* ------------------------------------------------------------------ */
/* layout                                                              */
/* ------------------------------------------------------------------ */

interface Item {
  tok: Tok;
  adv: number;
  size: number;
  frac?: { num: Item[]; den: Item[]; nw: number; dw: number };
}

function layoutOnce(paras: Tok[][], rects: PageRect[], st: Style, scale: number, opts: LayoutOptions): LayoutResult {
  const rng = makeRng(opts.seed);
  const size = st.size * scale;
  const lh = st.lineHeight * scale;
  const glyphs: Glyph[] = [];
  const underlines: Underline[] = [];
  const pageSet = new Set<number>();
  let overflow = false;
  let wordSeq = 0;
  const lastVariant = new Map<string, number>();
  if (!rects.length) return { glyphs, underlines, overflow: true, scale, pages: [] };

  const firstBaseline = (r: PageRect) =>
    r.firstBaseline ?? (opts.ruled ? r.y + lh - size * 0.1 : r.y + size * 0.95);
  let ri = 0;
  let y = firstBaseline(rects[0]);

  const itemOf = (tok: Tok, bs = size): Item => {
    const s = tok.level ? bs * 0.64 : bs;
    if (tok.frac) {
      const fs = s * 0.8;
      const num = tok.frac.num.map((t) => itemOf(t, fs));
      const den = tok.frac.den.map((t) => itemOf(t, fs));
      const nw = num.reduce((a, i) => a + i.adv, 0);
      const dw = den.reduce((a, i) => a + i.adv, 0);
      return { tok, adv: Math.max(nw, dw) + s * 0.3, size: s, frac: { num, den, nw, dw } };
    }
    if (tok.ch === ' ') return { tok, adv: s * 0.3 * st.wordSpacing, size: s };
    const own = customAdv(tok.ch);
    if (own !== undefined) return { tok, adv: own * s + st.letterSpacing * s, size: s };
    const sg = strokeOf(tok.ch);
    if (sg) return { tok, adv: sg.w * s + st.letterSpacing * s, size: s };
    return { tok, adv: measure(st.family, tok.ch) * s + st.letterSpacing * s, size: s };
  };

  /** find the rectangle the next line goes into; false when out of room */
  const reserveLine = (): PageRect => {
    while (y + size * 0.3 > rects[ri].y + rects[ri].h) {
      if (ri + 1 < rects.length) {
        ri++;
        y = firstBaseline(rects[ri]);
      } else {
        overflow = true;
        break;
      }
    }
    return rects[ri];
  };

  const emit = (items: Item[]) => {
    const rect = reserveLine();
    while (items.length && items[items.length - 1].tok.ch === ' ' && !items[items.length - 1].frac) items.pop();
    if (!items.length) {
      y += opts.ruled ? lh : lh * 0.7;
      return;
    }
    pageSet.add(rect.page);
    const j = st.jitter;
    let x = rect.x + rng.g() * 0.7 * j;
    const x0 = x;
    const slope = rng.g() * 0.0014 * j;
    const waveAmp = (0.4 + rng.u() * 0.5) * j * size * 0.05;
    const waveLen = 70 + rng.u() * 140;
    const phase = rng.u() * Math.PI * 2;
    let wordDy = rng.g() * size * 0.03 * j;
    let wid = wordSeq++;
    const deco = (kind: Underline['kind'], xa: number, xb: number, baseY: number, sz: number, w0: number) =>
      underlines.push({ page: rect.page, x0: xa, x1: xb, y: baseY + slope * ((xa + xb) / 2 - x0), size: sz, kind, w0, w1: wid });
    let ulStart: number | null = null;
    let ulW = 0;
    const closeUl = (xEnd: number) => {
      if (ulStart !== null) {
        deco('ul', ulStart, xEnd, y, size, ulW);
        ulStart = null;
      }
    };
    let ov: { kind: OverKind; id: number; x0: number; w0: number } | null = null;
    const closeOv = (xEnd: number) => {
      if (ov) {
        deco(ov.kind, ov.kind === 'rad' ? ov.x0 - size * 0.02 : ov.x0, xEnd, y, size, ov.w0);
        ov = null;
      }
    };
    /** put one character at (xx, base) with the usual hand jitter */
    const put = (it: Item, xx: number, base: number) => {
      const lvlShift = it.tok.level === 1 ? -0.42 * size : it.tok.level === -1 ? 0.2 * size : 0;
      const gy =
        base +
        slope * (xx - x0) +
        Math.sin(((xx - x0) / waveLen) * Math.PI * 2 + phase) * waveAmp +
        wordDy +
        rng.g() * size * 0.013 * j +
        lvlShift;
      const gs = it.size * (1 + rng.g() * 0.022 * j);
      const rot = ((rng.g() * 1.5 * j) * Math.PI) / 180;
      const alpha = Math.min(1, Math.max(0.55, 1 - Math.abs(rng.g()) * 0.07 * j));
      const gx = xx + rng.g() * size * 0.01 * j;
      const v = pickVariant(it.tok.ch, opts.seed, glyphs.length, lastVariant.get(it.tok.ch));
      if (v !== undefined) lastVariant.set(it.tok.ch, v);
      glyphs.push({ ch: it.tok.ch, page: rect.page, x: gx, y: gy, w: it.adv, size: gs, rot, alpha, idx: glyphs.length, word: wid, v });
    };
    for (const it of items) {
      const o = it.tok.over;
      if (ov && (!o || o.id !== ov.id)) closeOv(x);
      if (o && !ov) ov = { kind: o.kind, id: o.id, x0: x, w0: wid };
      if (it.tok.ch === ' ' && !it.frac) {
        x += it.adv * (1 + rng.g() * 0.14 * j);
        wordDy = wordDy * 0.5 + rng.g() * size * 0.03 * j;
        wid = wordSeq++;
        continue;
      }
      if (it.tok.ul && ulStart === null) {
        ulStart = x;
        ulW = wid;
      }
      if (!it.tok.ul) closeUl(x);
      if (it.frac) {
        const f = it.frac;
        const cx = x + it.adv / 2;
        let nx = cx - f.nw / 2;
        for (const c of f.num) {
          if (c.tok.ch !== ' ') put(c, nx, y - 0.44 * it.size);
          nx += c.adv;
        }
        let dx = cx - f.dw / 2;
        for (const c of f.den) {
          if (c.tok.ch !== ' ') put(c, dx, y + 0.4 * it.size);
          dx += c.adv;
        }
        deco('frac', x + it.size * 0.04, x + it.adv - it.size * 0.04, y, it.size, wid);
        x += it.adv;
        continue;
      }
      put(it, x, y);
      x += it.adv * (1 + rng.g() * 0.03 * j);
    }
    closeOv(x);
    closeUl(x);
    y += lh;
  };

  for (const para of paras) {
    if (!para.length) {
      emit([]);
      continue;
    }
    // split into words (runs of non-space) and spaces
    const words: Item[][] = [];
    let cur: Item[] = [];
    let curIsSpace = false;
    for (const t of para) {
      const isSp = t.ch === ' ';
      if (cur.length && isSp !== curIsSpace) {
        words.push(cur);
        cur = [];
      }
      curIsSpace = isSp;
      cur.push(itemOf(t));
    }
    if (cur.length) words.push(cur);

    let line: Item[] = [];
    let lineW = 0;
    for (const wd of words) {
      const isSp = wd[0].tok.ch === ' ';
      const ww = wd.reduce((s, i) => s + i.adv, 0);
      const limit = () => rects[Math.min(ri, rects.length - 1)].w;
      if (isSp) {
        if (line.length) {
          line.push(...wd);
          lineW += ww;
        } else if (wd.length) {
          // keep leading indentation of a paragraph
          line.push(...wd);
          lineW += ww;
        }
        continue;
      }
      if (line.length && lineW + ww > limit()) {
        emit(line);
        line = [];
        lineW = 0;
      }
      if (ww > limit()) {
        // single word longer than the line: hard-break by character
        for (const it of wd) {
          if (lineW + it.adv > limit() && line.length) {
            emit(line);
            line = [];
            lineW = 0;
          }
          line.push(it);
          lineW += it.adv;
        }
      } else {
        line.push(...wd);
        lineW += ww;
      }
    }
    emit(line);
  }

  return { glyphs, underlines, overflow, scale, pages: [...pageSet].sort((a, b) => a - b) };
}

export function layoutText(text: string, rects: PageRect[], style: Style, opts: LayoutOptions): LayoutResult {
  const src = style.mathMarkup ? normalizeMath(text, { chem: style.chem, fracs: style.fracs }) : text;
  const paras = parseMarkup(src, style.mathMarkup);
  if (!text.trim()) return { glyphs: [], underlines: [], overflow: false, scale: 1, pages: [] };
  let r = layoutOnce(paras, rects, style, 1, opts);
  if (!opts.autoFit || !r.overflow) return r;
  const min = opts.minScale ?? 0.6;
  let best = r;
  for (let s = 0.96; s >= min - 1e-6; s -= 0.04) {
    r = layoutOnce(paras, rects, style, s, opts);
    best = r;
    if (!r.overflow) break;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* drawing                                                             */
/* ------------------------------------------------------------------ */

/**
 * Draw all ink that belongs to `page`. The context must already be scaled so that
 * 1 unit = 1 pt.
 */
export function drawInk(ctx: CanvasRenderingContext2D, layout: LayoutResult, style: Style, page: number, erased?: ReadonlySet<number>) {
  ctx.save();
  ctx.fillStyle = style.color;
  ctx.strokeStyle = style.color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.textBaseline = 'alphabetic';
  const skew = Math.tan((style.slant * Math.PI) / 180);
  const pen = (size: number) => size * (0.058 + 0.03 * style.boldness);
  // words that were erased completely (their underline / fraction bar goes too)
  let goneWords: Set<number> | null = null;
  if (erased?.size) {
    const total = new Map<number, number>();
    const gone = new Map<number, number>();
    for (const g of layout.glyphs) {
      total.set(g.word, (total.get(g.word) ?? 0) + 1);
      if (erased.has(g.idx)) gone.set(g.word, (gone.get(g.word) ?? 0) + 1);
    }
    goneWords = new Set([...total].filter(([w, n]) => gone.get(w) === n).map(([w]) => w));
  }
  for (const g of layout.glyphs) {
    if (g.page !== page) continue;
    if (erased?.has(g.idx)) continue;
    const own = g.v !== undefined ? customGlyph(g.ch, g.v) : undefined;
    const sg = own ?? STROKES[g.ch];
    ctx.save();
    ctx.translate(g.x + g.w / 2, g.y);
    if (g.rot) ctx.rotate(g.rot);
    if (skew) ctx.transform(1, 0, -skew, 1, 0, 0);
    ctx.globalAlpha = g.alpha;
    if (sg) {
      // hand-drawn symbol (Greek, operators, arrows ...)
      ctx.scale(g.size, g.size);
      ctx.translate(-sg.w / 2, 0);
      ctx.lineWidth = pen(1);
      const p = own ? customPath(g.ch, g.v!) : strokePath(g.ch);
      if (p) ctx.stroke(p);
      for (const [cx, cy, r] of sg.dots ?? []) {
        ctx.beginPath();
        ctx.arc(cx, cy, r * (1 + style.boldness * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.font = `${g.size}px ${fontStack(style.family)}`;
      ctx.textAlign = 'center';
      ctx.fillText(g.ch, 0, 0);
      if (style.boldness > 0) {
        ctx.lineWidth = g.size * 0.028 * style.boldness;
        ctx.strokeText(g.ch, 0, 0);
      }
    }
    ctx.restore();
  }
  // wobbly lines: underlines, fraction bars, radical roofs, accents
  const rng = makeRng(layout.glyphs.length * 31 + 7);
  const OFFSET: Record<Underline['kind'], number> = { ul: 0.17, frac: -0.3, rad: -1.0, bar: -0.86, vec: -0.9, hat: -0.9 };
  for (const u of layout.underlines) {
    if (u.page !== page) continue;
    if (goneWords) {
      let all = true;
      for (let w = u.w0; w <= u.w1 && all; w++) if (!goneWords.has(w) && layout.glyphs.some((g) => g.word === w)) all = false;
      if (all) continue;
    }
    const base = u.y + OFFSET[u.kind] * u.size;
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = u.kind === 'ul' ? u.size * 0.06 * (1 + style.boldness) : pen(u.size) * 0.95;
    if (u.kind === 'hat') {
      const cx = (u.x0 + u.x1) / 2;
      const hw = Math.min(u.size * 0.2, (u.x1 - u.x0) / 2);
      ctx.beginPath();
      ctx.moveTo(cx - hw, base + u.size * 0.1);
      ctx.lineTo(cx + rng.g() * 0.2, base - u.size * 0.04);
      ctx.lineTo(cx + hw, base + u.size * 0.1);
      ctx.stroke();
      continue;
    }
    ctx.beginPath();
    const n = Math.max(2, Math.round((u.x1 - u.x0) / 14));
    ctx.moveTo(u.x0, base + rng.g() * 0.3);
    for (let i = 1; i <= n; i++) {
      const x = u.x0 + ((u.x1 - u.x0) * i) / n;
      const px = u.x0 + ((u.x1 - u.x0) * (i - 0.5)) / n;
      ctx.quadraticCurveTo(px, base + rng.g() * 0.5 * style.jitter, x, base + rng.g() * 0.3 * style.jitter + (i / n) * 0.8);
    }
    ctx.stroke();
    if (u.kind === 'vec') {
      const hl = u.size * 0.16;
      ctx.beginPath();
      ctx.moveTo(u.x1 - hl, base - hl * 0.7);
      ctx.lineTo(u.x1 + u.size * 0.02, base + 0.5);
      ctx.lineTo(u.x1 - hl, base + hl * 0.7);
      ctx.stroke();
    }
  }
  ctx.restore();
}