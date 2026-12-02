/**
 * The user's own hand-drawn maths / science symbols.
 *
 * Each symbol can have several samples ("variants"). The engine picks one per occurrence so repeated
 * symbols do not look stamped. Samples are stored as pen strokes in em units (baseline = 0, y points
 * DOWN, same space as the built-in stroke glyphs in strokes.ts) and drawn with the same pen settings,
 * so they pick up ink, thickness, messiness and slant like everything else.
 */
import type { StrokeGlyph } from './strokes';

export type Pt = [number, number];

export interface SymbolSample {
  id: string;
  /** advance width in em */
  w: number;
  /** pen strokes, points in em units */
  strokes: Pt[][];
}

export interface CustomSymbol {
  ch: string;
  samples: SymbolSample[];
}

export const MAX_SAMPLES = 8;

/** the capture window, in em: x 0..W, y TOP..BOTTOM (baseline is y = 0) */
export const VIEW = { w: 1.2, top: -1.0, bottom: 0.4 } as const;
/** guide heights shown while drawing */
export const GUIDES = { xHeight: -0.46, cap: -0.7 } as const;

/* ------------------------------------------------------------------ */
/* strokes -> drawable glyph                                           */
/* ------------------------------------------------------------------ */

function rdp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let worst = 0;
  let wi = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    // distance to the segment (a closed loop has a == b, so this must not assume a real line)
    const t = len2 ? Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2)) : 0;
    const d = Math.hypot(pts[i][0] - (ax + t * dx), pts[i][1] - (ay + t * dy));
    if (d > worst) {
      worst = d;
      wi = i;
    }
  }
  if (worst <= eps) return [pts[0], pts[pts.length - 1]];
  return [...rdp(pts.slice(0, wi + 1), eps).slice(0, -1), ...rdp(pts.slice(wi), eps)];
}

const f = (n: number) => +n.toFixed(3);

/** SVG path + dots for a list of strokes (smoothed with quadratic curves through the midpoints) */
export function strokesToGlyphParts(strokes: Pt[][]): Pick<StrokeGlyph, 'd' | 'dots'> {
  const parts: string[] = [];
  const dots: [number, number, number][] = [];
  for (const raw of strokes) {
    if (!raw.length) continue;
    const xs = raw.map((p) => p[0]);
    const ys = raw.map((p) => p[1]);
    const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (diag < 0.035) {
      dots.push([f(xs.reduce((a, b) => a + b, 0) / xs.length), f(ys.reduce((a, b) => a + b, 0) / ys.length), 0.045]);
      continue;
    }
    const p = rdp(raw, 0.006);
    if (p.length === 2) {
      parts.push(`M ${f(p[0][0])} ${f(p[0][1])} L ${f(p[1][0])} ${f(p[1][1])}`);
      continue;
    }
    let d = `M ${f(p[0][0])} ${f(p[0][1])}`;
    d += ` L ${f((p[0][0] + p[1][0]) / 2)} ${f((p[0][1] + p[1][1]) / 2)}`;
    for (let i = 1; i < p.length - 1; i++) {
      const mx = (p[i][0] + p[i + 1][0]) / 2;
      const my = (p[i][1] + p[i + 1][1]) / 2;
      d += ` Q ${f(p[i][0])} ${f(p[i][1])} ${f(mx)} ${f(my)}`;
    }
    const last = p[p.length - 1];
    d += ` L ${f(last[0])} ${f(last[1])}`;
    parts.push(d);
  }
  return { d: parts.join(' '), dots: dots.length ? dots : undefined };
}

/**
 * Turn raw drawn strokes (any position inside the capture window) into a sample:
 * shifted so the ink starts just inside the left edge, with the advance width set around it.
 * Returns null when there is nothing to keep.
 */
export function makeSample(strokes: Pt[][], id?: string): SymbolSample | null {
  const pts = strokes.flat();
  if (!pts.length) return null;
  const minX = Math.min(...pts.map((p) => p[0]));
  const maxX = Math.max(...pts.map((p) => p[0]));
  const pad = 0.06;
  const w = Math.max(0.2, maxX - minX + pad * 2);
  const off = (w - (maxX - minX)) / 2 - minX;
  return {
    id: id ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    w: f(w),
    strokes: strokes.filter((s) => s.length).map((s) => s.map(([x, y]) => [f(x + off), f(y)] as Pt)),
  };
}

/* ------------------------------------------------------------------ */
/* registry used by the engine                                         */
/* ------------------------------------------------------------------ */

interface Prepared {
  glyph: StrokeGlyph;
  path: Path2D | null;
}
interface Entry {
  adv: number;
  variants: Prepared[];
}

let registry = new Map<string, Entry>();
let version = 0;
const listeners = new Set<() => void>();

function prepare(s: SymbolSample): Prepared {
  const parts = strokesToGlyphParts(s.strokes);
  return { glyph: { w: s.w, d: parts.d, dots: parts.dots }, path: parts.d && typeof Path2D !== 'undefined' ? new Path2D(parts.d) : null };
}

function rebuild(list: CustomSymbol[]) {
  const m = new Map<string, Entry>();
  for (const sym of list) {
    if (!sym.samples.length) continue;
    const variants = sym.samples.map(prepare);
    m.set(sym.ch, { adv: variants.reduce((a, v) => a + v.glyph.w, 0) / variants.length, variants });
  }
  registry = m;
  version++;
  listeners.forEach((l) => l());
}

let current: CustomSymbol[] = [];

/** replace everything (used after loading from storage, import, edits) */
export function setCustomSymbols(list: CustomSymbol[]) {
  current = list.filter((s) => s.samples.length);
  rebuild(current);
}
export const getCustomSymbols = (): readonly CustomSymbol[] => current;
export const getCustomSymbol = (ch: string): CustomSymbol | undefined => current.find((s) => s.ch === ch);

export function subscribeSymbols(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export const symbolsVersion = () => version;

export const variantCount = (ch: string) => registry.get(ch)?.variants.length ?? 0;
/** advance width (em) for a character the user has drawn, otherwise undefined */
export const customAdv = (ch: string): number | undefined => registry.get(ch)?.adv;

export function customGlyph(ch: string, v: number): StrokeGlyph | undefined {
  const e = registry.get(ch);
  return e ? e.variants[((v % e.variants.length) + e.variants.length) % e.variants.length].glyph : undefined;
}
export function customPath(ch: string, v: number): Path2D | null {
  const e = registry.get(ch);
  return e ? e.variants[((v % e.variants.length) + e.variants.length) % e.variants.length].path : null;
}

/** deterministic variant for the n-th glyph of a layout, never the same twice in a row when there is a choice */
export function pickVariant(ch: string, seed: number, n: number, last: number | undefined): number | undefined {
  const count = variantCount(ch);
  if (!count) return undefined;
  let h = (seed ^ Math.imul(n + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  let v = (h ^ (h >>> 16)) % count;
  if (count > 1 && v === last) v = (v + 1) % count;
  return v;
}

/* ------------------------------------------------------------------ */
/* JSON export / import                                                */
/* ------------------------------------------------------------------ */

const FORMAT = 'handwriter-symbols';

export function exportSymbolsJson(list: readonly CustomSymbol[] = current): string {
  return JSON.stringify({ format: FORMAT, version: 1, exported: new Date().toISOString(), symbols: list }, null, 1);
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** validate and clean untrusted JSON; throws a readable error when it is not a symbols file */
export function parseSymbolsJson(text: string): CustomSymbol[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const root = data as { format?: unknown; symbols?: unknown };
  if (!root || typeof root !== 'object' || root.format !== FORMAT || !Array.isArray(root.symbols)) {
    throw new Error('That is not a Handwriter symbols file.');
  }
  const out: CustomSymbol[] = [];
  for (const s of root.symbols as { ch?: unknown; samples?: unknown }[]) {
    if (!s || typeof s.ch !== 'string' || [...s.ch].length !== 1 || /\s/.test(s.ch) || !Array.isArray(s.samples)) continue;
    const samples: SymbolSample[] = [];
    for (const raw of s.samples as { id?: unknown; w?: unknown; strokes?: unknown }[]) {
      if (!raw || !Array.isArray(raw.strokes) || !isNum(raw.w) || raw.w <= 0 || raw.w > 3) continue;
      const strokes: Pt[][] = [];
      for (const st of raw.strokes as unknown[]) {
        if (!Array.isArray(st)) continue;
        const pts = st
          .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && isNum(p[0]) && isNum(p[1]) && Math.abs(p[0]) < 5 && Math.abs(p[1]) < 5)
          .map((p) => [f(p[0]), f(p[1])] as Pt);
        if (pts.length) strokes.push(pts);
      }
      if (!strokes.length) continue;
      samples.push({ id: typeof raw.id === 'string' && raw.id ? raw.id : Math.random().toString(36).slice(2, 10), w: f(raw.w), strokes });
    }
    if (samples.length) out.push({ ch: s.ch, samples: samples.slice(0, MAX_SAMPLES) });
  }
  if (!out.length) throw new Error('No usable symbols found in that file.');
  return out;
}

/** merge imported symbols into an existing list (samples with an id that already exists are skipped) */
export function mergeSymbols(base: readonly CustomSymbol[], incoming: readonly CustomSymbol[]): CustomSymbol[] {
  const map = new Map(base.map((s) => [s.ch, { ch: s.ch, samples: [...s.samples] }]));
  for (const s of incoming) {
    const cur = map.get(s.ch) ?? { ch: s.ch, samples: [] };
    for (const smp of s.samples) {
      if (cur.samples.length >= MAX_SAMPLES) break;
      if (!cur.samples.some((x) => x.id === smp.id)) cur.samples.push(smp);
    }
    map.set(s.ch, cur);
  }
  return [...map.values()];
}
