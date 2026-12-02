import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SymbolMaker } from './components/SymbolMaker';
import { setCustomSymbols, subscribeSymbols, symbolsVersion } from './lib/customSymbols';
import { PageView, type RegionBox, type Tool } from './components/PageView';
import { FontMaker } from './components/FontMaker';
import { AiPanel } from './components/AiPanel';
import { BlankAiPanel } from './components/BlankAiPanel';
import { SymbolPalette } from './components/SymbolPalette';
import { useAiState } from './components/AiSettings';
import type { AiFillResult } from './lib/ai/fill';
import { readAnswerFile } from './lib/ai/readDoc';
import { BUILTIN_FONTS, loadCustomFont, registerFontData, unregisterFont, type HandFont } from './lib/fonts';
import { loadStoredFonts, loadStoredSymbols, removeStoredFont, saveFont } from './lib/fontStore';
import {
  drawInk,
  ensureFont,
  hashSeed,
  layoutText,
  resetMeasureCache,
  type Glyph,
  type LayoutResult,
  type PageRect,
  type Style,
} from './lib/handwriting';
import { blankRects, defaultPaper, drawPaper, paperDims, type Paper } from './lib/paper';
import { detectFields, parseAnswerBlob, type Field } from './lib/questions';
import { loadImage, loadPdf, type SourceDoc } from './lib/sourceDoc';
import { download, exportDocx, exportImage, exportPdf, exportZip, type ExportSource, type ImageType } from './lib/exporter';
import { drawStrokes, strokeNear, type Stroke } from './lib/pen';
import { makeSampleWorksheet, SAMPLE_ANSWERS } from './lib/sample';

type Mode = 'blank' | 'doc';
type Box = { x: number; y: number; w: number; h: number };
type ErasedMap = Record<string, { sig: number; idx: number[] }>;
/** undo history: pen strokes drawn / removed, glyphs erased */
type Op =
  | { t: 'stroke'; key: string; stroke: Stroke }
  | { t: 'penErase'; key: string; removed: Stroke[] }
  | { t: 'erase'; key: string; prev: ErasedMap[string] | undefined }
  | { t: 'restoreAll'; key: string; prev: ErasedMap };
const noStrokes: Stroke[] = [];
const noBoxes: Box[] = [];
type Fmt = 'pdf' | 'docx' | 'jpg' | 'png' | 'webp';
const IMG: Record<'jpg' | 'png' | 'webp', { type: ImageType; ext: string }> = {
  jpg: { type: 'image/jpeg', ext: 'jpg' },
  png: { type: 'image/png', ext: 'png' },
  webp: { type: 'image/webp', ext: 'webp' },
};
type DrawMode = { kind: 'new' } | { kind: 'append'; fieldId: string } | null;

const INKS = [
  { name: 'Blue pen', color: '#1b3a8a' },
  { name: 'Black pen', color: '#1c1c22' },
  { name: 'Blue-black', color: '#16254f' },
  { name: 'Red pen', color: '#b3261e' },
  { name: 'Pencil', color: '#4a4a4f' },
];

const BLANK_DEMO = `Dear diary,

Today I finally built a tool that turns typed text into handwriting. Type here and your text appears on the page, one wobbly letter at a time.

You can also switch to "My document", upload a worksheet, and it will write each answer in the empty space under the matching question.`;

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  fmt?: (v: number) => string;
}) {
  return (
    <label className="slider">
      <span>
        {props.label}
        <b>{props.fmt ? props.fmt(props.value) : props.value}</b>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(+e.target.value)}
      />
    </label>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>('blank');
  const [doc, setDoc] = useState<SourceDoc | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [blankText, setBlankText] = useState(BLANK_DEMO);
  const [blob, setBlob] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [fonts, setFonts] = useState<HandFont[]>(BUILTIN_FONTS);
  const [family, setFamily] = useState('Caveat');
  const [size, setSize] = useState(15);
  const [lineSpacing, setLineSpacing] = useState(1.35);
  const [color, setColor] = useState(INKS[0].color);
  const [jitter, setJitter] = useState(1);
  const [slant, setSlant] = useState(0);
  const [letterSpacing, setLetterSpacing] = useState(0);
  const [wordSpacing, setWordSpacing] = useState(1);
  const [boldness, setBoldness] = useState(0.3);
  const [mathMarkup, setMathMarkup] = useState(true);
  const [chem, setChem] = useState(true);
  const [fracs, setFracs] = useState(true);
  const [autoFit, setAutoFit] = useState(true);
  const [seed, setSeed] = useState(1);
  const [paper, setPaper] = useState<Paper>(defaultPaper);

  const [zoom, setZoom] = useState(() => (window.innerWidth < 1250 ? 0.75 : 1.25));
  const [renderScale, setRenderScale] = useState(2.5);
  const [showRegions, setShowRegions] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState<DrawMode>(null);
  const [fontEpoch, setFontEpoch] = useState(0);
  const ai = useAiState();
  const [tool, setToolState] = useState<Tool>('select');
  const [penWidth, setPenWidth] = useState(1.3);
  const [strokesBy, setStrokesBy] = useState<Record<string, Stroke[]>>({});
  const [erased, setErased] = useState<ErasedMap>({});
  const [ops, setOps] = useState<Op[]>([]);
  const [hover, setHover] = useState<{ page: number; boxes: Box[] } | null>(null);
  const [fmt, setFmt] = useState<Fmt>('pdf');
  const [quality, setQuality] = useState(0.92);
  const [res, setRes] = useState(3);
  const strokesRef = useRef(strokesBy);
  strokesRef.current = strokesBy;
  const erasedRef = useRef(erased);
  erasedRef.current = erased;
  const dragHadOp = useRef(false);
  const [prevBlank, setPrevBlank] = useState<string | null>(null);
  const [extraOn, setExtraOn] = useState(false);
  const [extraKind, setExtraKind] = useState<Paper['kind']>('lined');
  const customCounter = useRef(0);
  const [showMaker, setShowMaker] = useState(false);
  const [showSymbols, setShowSymbols] = useState(false);
  const symEpoch = useSyncExternalStore(subscribeSymbols, symbolsVersion);
  const [aiMeta, setAiMeta] = useState<Record<string, { confidence?: number; note?: string; empty: boolean }>>({});
  const [aiUnmatched, setAiUnmatched] = useState<string[]>([]);
  const [prevAnswers, setPrevAnswers] = useState<Record<string, string> | null>(null);

  /* ---------- fonts ---------- */
  // bring back the user's own fonts saved in a previous visit
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const stored = await loadStoredFonts();
        const ok: HandFont[] = [];
        for (const s of stored) {
          try {
            await registerFontData(s.family, s.data);
            ok.push({ family: s.family, adj: s.adj, custom: true, stored: true });
          } catch {
            /* corrupt entry: skip */
          }
        }
        if (alive && ok.length) {
          setFonts((fs) => [...fs.filter((f) => !ok.some((o) => o.family === f.family)), ...ok]);
        }
      } catch {
        /* IndexedDB unavailable */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // bring back the user's own hand-drawn symbols
  useEffect(() => {
    loadStoredSymbols()
      .then((list) => list.length && setCustomSymbols(list))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    ensureFont(family).then(() => {
      if (!alive) return;
      resetMeasureCache();
      setFontEpoch((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [family]);

  /* ---------- zoom -> bitmap resolution (debounced) ---------- */
  useEffect(() => {
    const t = setTimeout(() => setRenderScale(Math.min(3, zoom * Math.max(1, window.devicePixelRatio || 1))), 200);
    return () => clearTimeout(t);
  }, [zoom]);

  /* ---------- style ---------- */
  const font = fonts.find((f) => f.family === family) ?? fonts[0];
  const ruled = mode === 'blank' && paper.kind === 'lined';
  const style: Style = useMemo(() => {
    const s = size * font.adj;
    return {
      family,
      size: s,
      lineHeight: ruled ? paper.spacing : s * lineSpacing,
      color,
      jitter,
      slant,
      letterSpacing,
      wordSpacing,
      boldness,
      mathMarkup,
      chem,
      fracs,
    };
  }, [family, size, font.adj, ruled, paper.spacing, lineSpacing, color, jitter, slant, letterSpacing, wordSpacing, boldness, mathMarkup, chem, fracs]);

  /* ---------- layout ---------- */
  const dAnswers = useDeferredValue(answers);
  const dBlank = useDeferredValue(blankText);

  /* Questions with no answer space can be answered on blank pages added after the document. */
  const noSpace = useMemo(() => (mode === 'doc' ? fields.filter((f) => !f.rects.length) : []), [mode, fields]);
  const extraPaper: Paper = useMemo(
    () => ({
      ...paper,
      kind: extraKind,
      spacing: Math.min(34, Math.max(18, Math.round(style.size * 1.9))),
      marginLine: extraKind === 'lined',
    }),
    [paper, extraKind, style.size],
  );

  const computed = useMemo(() => {
    void fontEpoch;
    void symEpoch;
    const items: { id: string; layout: LayoutResult; rects: number; sig: number }[] = [];
    const flags = `|${style.mathMarkup}|${style.chem}|${style.fracs}`;
    if (mode === 'blank') {
      let layout: LayoutResult | null = null;
      let pages = 1;
      for (pages = 1; pages <= 40; pages++) {
        layout = layoutText(dBlank, blankRects(paper, pages), style, { seed, ruled, autoFit: false });
        if (!layout.overflow) break;
      }
      pages = Math.min(pages, 40);
      items.push({ id: 'blank', layout: layout!, rects: pages, sig: hashSeed(dBlank + flags) });
      const { w, h } = paperDims(paper);
      return { items, pages: Array.from({ length: pages }, () => ({ width: w, height: h })) };
    }
    if (!doc) return { items, pages: [] as { width: number; height: number }[] };
    for (const f of fields) {
      const layout = layoutText(dAnswers[f.id] ?? '', f.rects, style, {
        seed: hashSeed(f.id) + seed * 7919,
        autoFit,
        minScale: 0.55,
      });
      items.push({ id: f.id, layout, rects: f.rects.length, sig: hashSeed((dAnswers[f.id] ?? '') + flags) });
    }
    const pages = doc.pages.map((p) => ({ width: p.width, height: p.height }));
    const toWrite = extraOn ? noSpace.filter((f) => (dAnswers[f.id] ?? '').trim()) : [];
    if (toWrite.length) {
      const last = doc.pages[doc.pages.length - 1];
      const dims = { w: last.width, h: last.height };
      const text = toWrite.map((f) => `${f.label}\n${dAnswers[f.id].trim()}`).join('\n\n');
      const xs = { ...style, lineHeight: extraKind === 'blank' ? style.size * lineSpacing : extraPaper.spacing };
      const isRuled = extraKind === 'lined';
      let layout: LayoutResult | null = null;
      let n = 1;
      for (; n <= 40; n++) {
        layout = layoutText(text, blankRects(extraPaper, n, dims, pages.length), xs, {
          seed: hashSeed('extra') + seed * 7919,
          ruled: isRuled,
          autoFit: false,
        });
        if (!layout.overflow) break;
      }
      n = Math.min(n, 40);
      items.push({ id: 'extra', layout: layout!, rects: n, sig: hashSeed(text + flags) });
      for (let k = 0; k < n; k++) pages.push({ width: dims.w, height: dims.h });
    }
    return { items, pages };
  }, [mode, doc, fields, dAnswers, dBlank, paper, style, seed, ruled, autoFit, fontEpoch, symEpoch, extraOn, noSpace, extraKind, extraPaper, lineSpacing]);
  const extraStart = doc ? doc.pages.length : 0;
  const extraCount = mode === 'doc' ? Math.max(0, computed.pages.length - extraStart) : 0;

  /* ---------- erased text, pen strokes ---------- */
  const key = mode === 'doc' ? 'doc' : 'blank';
  const erasedSets = useMemo(() => {
    const m = new Map<string, Set<number>>();
    for (const it of computed.items) {
      const r = erased[key + ':' + it.id];
      if (r && r.sig === it.sig && r.idx.length) m.set(it.id, new Set(r.idx));
    }
    return m;
  }, [computed, erased, key]);
  const penStrokes = strokesBy[key] ?? noStrokes;
  const strokesByPage = useMemo(() => {
    const m = new Map<number, Stroke[]>();
    for (const s of penStrokes) m.set(s.page, [...(m.get(s.page) ?? []), s]);
    return m;
  }, [penStrokes]);

  /** the generated handwriting only (the preview draws the user's pen strokes on a layer of their own) */
  const drawInkText = useCallback(
    (ctx: CanvasRenderingContext2D, page: number) => {
      for (const it of computed.items) drawInk(ctx, it.layout, style, page, erasedSets.get(it.id));
    },
    [computed, style, erasedSets],
  );
  /** everything that ends up in a saved file */
  const drawInkAll = useCallback(
    (ctx: CanvasRenderingContext2D, page: number) => {
      drawInkText(ctx, page);
      drawStrokes(ctx, penStrokes, page);
    },
    [drawInkText, penStrokes],
  );

  const drawBg = useCallback(
    async (canvas: HTMLCanvasElement, page: number, scale: number) => {
      const added = mode === 'doc' && !!doc && page >= doc.pages.length;
      if (mode === 'doc' && doc && !added) return doc.renderBg(page, canvas, scale);
      const last = doc?.pages[doc.pages.length - 1];
      const { w, h } = added && last ? { w: last.width, h: last.height } : paperDims(paper);
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.save();
      ctx.scale(canvas.width / w, canvas.height / h);
      drawPaper(ctx, added ? extraPaper : paper, { w, h });
      ctx.restore();
    },
    [mode, doc, paper, extraPaper],
  );

  const exportSource = useCallback(
    (): ExportSource => ({
      doc: mode === 'doc' ? doc : null,
      pages: computed.pages,
      drawBg,
      drawInk: drawInkAll,
      hasInk: (i) => computed.items.some((it) => it.layout.pages.includes(i)) || penStrokes.some((s) => s.page === i),
    }),
    [mode, doc, computed, drawBg, drawInkAll, penStrokes],
  );

  /* ---------- editing the handwriting: erase + pen ---------- */
  const pickTool = (t: Tool) => {
    setToolState(t);
    setDrawMode(null);
    setHover(null);
  };
  const pushOp = (op: Op, merge: boolean) =>
    setOps((o) => {
      const l = o[o.length - 1];
      if (merge && l && l.t === op.t && l.key === op.key) {
        if (l.t === 'penErase' && op.t === 'penErase') return [...o.slice(0, -1), { ...l, removed: [...l.removed, ...op.removed] }];
        if (l.t === 'erase') return o; // keep the state from before the drag started
      }
      return [...o.slice(-200), op];
    });
  const setStrokes = (k: string, list: Stroke[]) => {
    const next = { ...strokesRef.current, [k]: list };
    strokesRef.current = next;
    setStrokesBy(next);
  };
  const setErasedNow = (next: ErasedMap) => {
    erasedRef.current = next;
    setErased(next);
  };
  const onStroke = useCallback(
    (s: Stroke) => {
      setStrokes(key, [...(strokesRef.current[key] ?? []), s]);
      pushOp({ t: 'stroke', key, stroke: s }, false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  const boxOf = (g: Glyph): Box => ({ x: g.x, y: g.y - g.size * 0.85, w: g.w, h: g.size * 1.15 });
  /** the letter (or whole word) of generated handwriting under a point on a page */
  const findTarget = (page: number, x: number, y: number, word: boolean) => {
    let best: { id: string; g: Glyph } | null = null;
    let bd = Infinity;
    for (const it of computed.items) {
      const er = erasedSets.get(it.id);
      for (const g of it.layout.glyphs) {
        if (g.page !== page || er?.has(g.idx)) continue;
        const b = boxOf(g);
        if (x < b.x - 1.5 || x > b.x + b.w + 1.5 || y < b.y - 1.5 || y > b.y + b.h + 1.5) continue;
        const d = Math.hypot(x - b.x - b.w / 2, y - b.y - b.h / 2);
        if (d < bd) {
          bd = d;
          best = { id: it.id, g };
        }
      }
    }
    if (!best) return null;
    const it = computed.items.find((i) => i.id === best!.id)!;
    const er = erasedSets.get(it.id);
    const hit = best.g;
    const gl = word ? it.layout.glyphs.filter((g) => g.page === page && g.word === hit.word && !er?.has(g.idx)) : [hit];
    const bs = gl.map(boxOf);
    const x0 = Math.min(...bs.map((b) => b.x));
    const y0 = Math.min(...bs.map((b) => b.y));
    const x1 = Math.max(...bs.map((b) => b.x + b.w));
    const y1 = Math.max(...bs.map((b) => b.y + b.h));
    return { id: it.id, sig: it.sig, idxs: gl.map((g) => g.idx), box: { x: x0 - 1, y: y0 - 1, w: x1 - x0 + 2, h: y1 - y0 + 2 } };
  };

  const onErase = (page: number, x: number, y: number, begin: boolean) => {
    if (begin) dragHadOp.current = false;
    if (tool === 'erasePen') {
      const list = strokesRef.current[key] ?? [];
      const removed = list.filter((s) => s.page === page && strokeNear(s, x, y, 2.5));
      if (!removed.length) return;
      setStrokes(key, list.filter((s) => !removed.includes(s)));
      pushOp({ t: 'penErase', key, removed }, dragHadOp.current);
      dragHadOp.current = true;
      return;
    }
    const t = findTarget(page, x, y, tool === 'eraseWord');
    if (!t) return;
    const ek = key + ':' + t.id;
    const cur = erasedRef.current[ek];
    const base = cur && cur.sig === t.sig ? cur.idx : [];
    setErasedNow({ ...erasedRef.current, [ek]: { sig: t.sig, idx: [...new Set([...base, ...t.idxs])] } });
    pushOp({ t: 'erase', key: ek, prev: cur }, dragHadOp.current);
    dragHadOp.current = true;
    setHover(null);
  };
  const onHover = (page: number, x: number | null, y: number | null) => {
    if (x === null || y === null || tool === 'erasePen') return setHover((h) => (h ? null : h));
    const t = findTarget(page, x, y, tool === 'eraseWord');
    setHover((h) => {
      if (!t) return h ? null : h;
      return h && h.page === page && JSON.stringify(h.boxes[0]) === JSON.stringify(t.box) ? h : { page, boxes: [t.box] };
    });
  };

  const undo = () => {
    const l = ops[ops.length - 1];
    if (!l) return;
    setOps(ops.slice(0, -1));
    if (l.t === 'stroke') setStrokes(l.key, (strokesRef.current[l.key] ?? []).filter((s) => s !== l.stroke));
    else if (l.t === 'penErase') setStrokes(l.key, [...(strokesRef.current[l.key] ?? []), ...l.removed]);
    else if (l.t === 'erase') {
      const n = { ...erasedRef.current };
      if (l.prev) n[l.key] = l.prev;
      else delete n[l.key];
      setErasedNow(n);
    } else setErasedNow(l.prev);
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const anyErased = erasedSets.size > 0;
  const restoreErased = () => {
    const prev = erasedRef.current;
    setErasedNow(Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith(key + ':'))));
    pushOp({ t: 'restoreAll', key: '*', prev }, false);
  };
  const clearPen = () => {
    const removed = strokesRef.current[key] ?? [];
    if (!removed.length) return;
    setStrokes(key, []);
    pushOp({ t: 'penErase', key, removed }, false);
  };
  /* ---------- document loading ---------- */
  const openFile = async (file: File) => {
    setError(null);
    setBusy('Reading document…');
    try {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const d = isPdf ? await loadPdf(file) : await loadImage(file);
      doc?.destroy();
      setDoc(d);
      setMode('doc');
      setDrawMode(null);
      setSelectedId(null);
      setExtraOn(false);
      setStrokesBy((s) => ({ ...s, doc: [] }));
      setErased((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('doc:'))));
      setOps([]);
      if (isPdf) {
        const det = detectFields(d.pages);
        setFields(det.fields);
        setNote(det.note);
        setSize(Math.round(Math.min(24, Math.max(8, det.bodySize))));
      } else {
        setFields([]);
        setNote('Images have no text to analyse. Use “Draw region” to mark where each answer goes.');
      }
    } catch (e) {
      console.error(e);
      setError(`Could not open that file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const openSample = async () => {
    await openFile(await makeSampleWorksheet());
    setBlob(SAMPLE_ANSWERS);
    const parsed = parseAnswerBlob(SAMPLE_ANSWERS);
    setAnswers(parsed.answers);
  };

  const redetect = () => {
    if (!doc || doc.kind !== 'pdf') return;
    const det = detectFields(doc.pages);
    const custom = fields.filter((f) => f.custom);
    setFields([...det.fields, ...custom]);
    setNote(det.note);
  };

  /* ---------- typed document -> blank / lined pages ---------- */
  const [blankNote, setBlankNote] = useState<string | null>(null);
  const loadTypedDoc = async (file: File) => {
    setBlankNote(null);
    try {
      const r = await readAnswerFile(file, { for: 'handwrite', underlineHeadings: mathMarkup });
      if (!r.text.trim()) throw new Error('No text found in it.');
      setBlankText(r.text);
      setBlankNote(`Loaded ${file.name}. ` + (r.warning ?? 'Edit the text below if you want to change anything.'));
    } catch (e) {
      setBlankNote(`Could not read ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /* ---------- answers ---------- */
  const applyBlob = () => {
    const parsed = parseAnswerBlob(blob);
    const ids = new Set(fields.map((f) => f.id));
    const missing = parsed.order.filter((id) => !ids.has(id));
    setAnswers((a) => ({ ...a, ...parsed.answers }));
    const filled = parsed.order.filter((id) => ids.has(id)).length;
    setNote(
      `Filled ${filled} answer${filled === 1 ? '' : 's'}.` +
        (missing.length ? ` No matching question for: ${missing.join(', ')}.` : '') +
        (parsed.preamble ? ' Text before the first numbered answer was ignored.' : ''),
    );
  };

  const applyAi = (r: AiFillResult) => {
    setPrevAnswers(answers);
    const next = { ...answers };
    const meta: Record<string, { confidence?: number; note?: string; empty: boolean }> = {};
    let filled = 0;
    for (const f of fields) {
      const a = r.answers.find((x) => x.id === f.id);
      const has = !!a?.answer;
      if (has) {
        next[f.id] = a!.answer;
        filled++;
      }
      meta[f.id] = { confidence: a?.confidence, note: a?.note, empty: !has };
    }
    setAnswers(next);
    setAiMeta(meta);
    setAiUnmatched(r.unmatched);
    const missing = fields.length - filled;
    setNote(
      `AI filled ${filled} of ${fields.length} answers.` +
        (missing ? ` ${missing} had no matching answer in your document (existing text was kept). ` : ' ') +
        'Check each one below before saving.',
    );
  };
  const undoAi = () => {
    if (!prevAnswers) return;
    setAnswers(prevAnswers);
    setPrevAnswers(null);
    setAiMeta({});
    setAiUnmatched([]);
  };

  /* ---------- regions ---------- */
  const updateRect = useCallback((id: string, idx: number, rect: PageRect) => {
    setFields((fs) => fs.map((f) => (f.id === id ? { ...f, rects: f.rects.map((r, i) => (i === idx ? rect : r)) } : f)));
  }, []);
  const deleteRect = useCallback((id: string, idx: number) => {
    setFields((fs) => fs.map((f) => (f.id === id ? { ...f, rects: f.rects.filter((_, i) => i !== idx) } : f)));
  }, []);
  const onDrawn = useCallback(
    (rect: PageRect) => {
      if (!drawMode) return;
      if (drawMode.kind === 'append') {
        setFields((fs) => fs.map((f) => (f.id === drawMode.fieldId ? { ...f, rects: [...f.rects, rect] } : f)));
      } else {
        const n = ++customCounter.current;
        const id = `region${n}`;
        setFields((fs) => [...fs, { id, label: `Region ${n}`, snippet: 'Custom area', text: '', rects: [rect], custom: true }]);
        setSelectedId(id);
      }
      setDrawMode(null);
    },
    [drawMode],
  );

  const focusField = (f: Field) => {
    setSelectedId(f.id);
    const r = f.rects[0];
    if (r) document.querySelector(`[data-page="${r.page}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /* ---------- export ---------- */
  const baseName = (mode === 'doc' && doc ? doc.name.replace(/\.[^.]+$/, '') : 'handwriting') + '-handwritten';
  const run = async (label: string, fn: () => Promise<void>) => {
    setError(null);
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      console.error(e);
      setError(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const imgFmt = fmt === 'jpg' || fmt === 'webp' ? fmt : 'png';
  const saveFile = () =>
    run('Preparing your file…', async () => {
      const src = exportSource();
      if (fmt === 'pdf') return download(await exportPdf(src, res), baseName + '.pdf');
      if (fmt === 'docx') return download(await exportDocx(src, res), baseName + '.docx');
      const { type, ext } = IMG[fmt];
      if (src.pages.length === 1) return download(await exportImage(src, 0, type, quality, res), `${baseName}.${ext}`);
      download(await exportZip(src, type, ext, quality, res), `${baseName}-pages.zip`);
    });
  const savePage = (page: number) =>
    run('Rendering image…', async () => {
      const { type, ext } = IMG[imgFmt];
      download(await exportImage(exportSource(), page, type, quality, res), `${baseName}-p${page + 1}.${ext}`);
    });
  const addFont = async (file: File) => {
    try {
      const { font: f, data } = await loadCustomFont(file);
      setFonts((fs) => [...fs.filter((x) => x.family !== f.family), f]);
      setFamily(f.family);
      await saveFont({ family: f.family, adj: f.adj, data }).catch(() => undefined);
    } catch (e) {
      setError(`Could not load font: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const fontCreated = (f: HandFont) => {
    setFonts((fs) => [...fs.filter((x) => x.family !== f.family), f]);
    setFamily(f.family);
    resetMeasureCache();
    setFontEpoch((n) => n + 1);
  };

  const downloadFont = async () => {
    const stored = (await loadStoredFonts().catch(() => [])).find((s) => s.family === family);
    if (!stored) return setError('That font is not saved in this browser, so it cannot be downloaded.');
    download(new Blob([stored.data], { type: 'font/otf' }), family.replace(/[^\w-]+/g, '-') + '.otf');
  };

  const removeFont = async () => {
    if (!font.custom || !window.confirm(`Remove the font “${family}” from this browser?`)) return;
    unregisterFont(family);
    await removeStoredFont(family).catch(() => undefined);
    setFonts((fs) => fs.filter((f) => f.family !== family));
    setFamily('Caveat');
  };

  /* ---------- derived ---------- */
  const regionsByPage = useMemo(() => {
    const m = new Map<number, RegionBox[]>();
    for (const f of fields) {
      const it = computed.items.find((x) => x.id === f.id);
      const hasText = !!(answers[f.id] ?? '').trim();
      const problem = hasText && (!!it?.layout.overflow || f.rects.length === 0);
      f.rects.forEach((rect, rectIdx) => {
        const arr = m.get(rect.page) ?? [];
        arr.push({ fieldId: f.id, rectIdx, rect, label: f.label, problem });
        m.set(rect.page, arr);
      });
    }
    return m;
  }, [fields, computed, answers]);

  const noRegions: RegionBox[] = [];
  const totalPages = computed.pages.length;
  const anyOverflow =
    mode === 'doc' &&
    fields.some(
      (f) =>
        (answers[f.id] ?? '').trim() &&
        !(extraOn && !f.rects.length) &&
        computed.items.find((i) => i.id === f.id)?.layout.overflow,
    );

  return (
    <div className="app">
      {showMaker && (
        <FontMaker
          onClose={() => setShowMaker(false)}
          onCreated={fontCreated}
          existing={fonts.filter((f) => f.custom).map((f) => f.family)}
        />
      )}
      {showSymbols && <SymbolMaker onClose={() => setShowSymbols(false)} />}
      <aside className="side">
        <header>
          <h1>
            <span className="logo">✎</span> Handwriter
          </h1>
          <p className="sub">Turn typed text into handwriting on blank paper or your own documents.</p>
        </header>

        <div className="tabs">
          <button className={mode === 'blank' ? 'on' : ''} onClick={() => setMode('blank')}>
            Blank page
          </button>
          <button className={mode === 'doc' ? 'on' : ''} onClick={() => setMode('doc')}>
            My document
          </button>
        </div>

        {error && <div className="alert err">{error}</div>}

        {/* ------------- content ------------- */}
        {mode === 'blank' ? (
          <section>
            <h2>1. Your text</h2>
            <label className="drop">
              <input
                type="file"
                accept=".docx,.pdf,.txt,.md,.markdown,text/plain,application/pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadTypedDoc(f);
                  e.target.value = '';
                }}
              />
              <b>Upload a typed document</b>
              <span>Word, PDF, .txt or .md: its text is handwritten on the page below</span>
            </label>
            {blankNote && <div className="alert info">{blankNote}</div>}
            <textarea
              className="big"
              rows={9}
              data-math
              value={blankText}
              onChange={(e) => setBlankText(e.target.value)}
              placeholder="Type or paste what should be written…"
            />
            <SymbolPalette onDrawOwn={() => setShowSymbols(true)} />
            <BlankAiPanel
              ai={ai}
              text={blankText}
              onResult={(t) => {
                setPrevBlank(blankText);
                setBlankText(t);
              }}
              canUndo={prevBlank !== null}
              onUndo={() => {
                if (prevBlank !== null) setBlankText(prevBlank);
                setPrevBlank(null);
              }}
            />
          </section>
        ) : (
          <>
            <section>
              <h2>1. Your document</h2>
              <label className="drop">
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void openFile(f);
                    e.target.value = '';
                  }}
                />
                <b>{doc ? 'Replace document' : 'Choose a PDF or image'}</b>
                <span>{doc ? doc.name : 'Worksheets, assignments, forms — nothing is uploaded anywhere'}</span>
              </label>
              {!doc && (
                <button className="ghost" onClick={() => void openSample()}>
                  Try it with a sample worksheet
                </button>
              )}
            </section>

            {doc && (
              <section>
                <h2>2. Answers</h2>
                {note && <div className="alert info">{note}</div>}
                <AiPanel ai={ai} fields={fields} onResult={applyAi} canUndo={!!prevAnswers} onUndo={undoAi} />
                {aiUnmatched.length > 0 && (
                  <details>
                    <summary>Parts of your document that were not used ({aiUnmatched.length})</summary>
                    <ul className="plain">
                      {aiUnmatched.map((u, i) => (
                        <li key={i}>{u}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <details open={false}>
                  <summary>Or paste answers already split by number (no AI)</summary>
                  <textarea
                    rows={7}
                    value={blob}
                    onChange={(e) => setBlob(e.target.value)}
                    placeholder={'1. First answer\n2. Second answer\n3a) Part a\n3b) Part b'}
                  />
                  <button className="primary small" onClick={applyBlob} disabled={!blob.trim()}>
                    Split into questions
                  </button>
                </details>

                {noSpace.length > 0 && (
                  <div className="alert info extra">
                    {extraOn ? (
                      <>
                        <b>Answering on added blank pages.</b>{' '}
                        {extraCount
                          ? `Answers for ${noSpace.map((f) => f.label).join(', ')} are written on ${extraCount} page${extraCount === 1 ? '' : 's'} added to the end, each headed by its question number.`
                          : `Pages will be added to the end once ${noSpace.length === 1 ? 'the question has' : 'these questions have'} an answer.`}
                        <div className="row">
                          <select value={extraKind} onChange={(e) => setExtraKind(e.target.value as Paper['kind'])}>
                            <option value="lined">Lined</option>
                            <option value="blank">Blank</option>
                            <option value="grid">Grid</option>
                          </select>
                          <button className="link" onClick={() => setExtraOn(false)}>
                            Remove added pages
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <b>No answer space found</b> after {noSpace.length === fields.length ? 'any question' : noSpace.map((f) => f.label).join(', ')}.
                        Answer {noSpace.length === fields.length ? 'them' : 'those'} on blank pages added to the end of your document, each answer headed by its question number?
                        <div className="row">
                          <button className="primary small" onClick={() => setExtraOn(true)}>
                            ＋ Add blank answer pages
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <SymbolPalette onDrawOwn={() => setShowSymbols(true)} />

                <div className="tools">
                  <button className="small" onClick={() => { pickTool('select'); setDrawMode({ kind: 'new' }); }} disabled={drawMode?.kind === 'new'}>
                    ＋ Draw region
                  </button>
                  {doc.kind === 'pdf' && (
                    <button className="small" onClick={redetect}>
                      ↻ Re-detect
                    </button>
                  )}
                </div>
                {drawMode && (
                  <div className="alert info">
                    Drag on a page to mark the area. <button className="link" onClick={() => setDrawMode(null)}>Cancel</button>
                  </div>
                )}

                <div className="fields">
                  {fields.map((f) => {
                    const it = computed.items.find((i) => i.id === f.id);
                    const text = answers[f.id] ?? '';
                    let status: { cls: string; msg: string } | null = null;
                    if (text.trim()) {
                      if (!f.rects.length)
                        status = extraOn
                          ? { cls: 'ok', msg: 'On the added pages' }
                          : { cls: 'bad', msg: 'No space found – draw an area or use blank pages' };
                      else if (it?.layout.overflow) status = { cls: 'bad', msg: 'Too long for the space' };
                      else if (it && it.layout.scale < 0.999)
                        status = { cls: 'warn', msg: `Shrunk to ${Math.round(it.layout.scale * 100)}% to fit` };
                      else status = { cls: 'ok', msg: 'Fits' };
                    }
                    return (
                      <div key={f.id} className={'field' + (selectedId === f.id ? ' sel' : '')} onClick={() => focusField(f)}>
                        <div className="fhead">
                          <b>{f.label}</b>
                          <span className="snip">{f.snippet}</span>
                        </div>
                        {f.custom && (
                          <input
                            type="text"
                            value={f.text}
                            placeholder="Which question is this for? (helps the AI match)"
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setFields((fs) => fs.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)))}
                          />
                        )}
                        <textarea
                          rows={Math.min(8, Math.max(2, text.split('\n').length + Math.floor(text.length / 60)))}
                          value={text}
                          onFocus={() => setSelectedId(f.id)}
                          onChange={(e) => setAnswers((a) => ({ ...a, [f.id]: e.target.value }))}
                          placeholder="Answer…"
                          data-math
                        />
                        {aiMeta[f.id] && (
                          <div className={'ainote' + (aiMeta[f.id].empty || (aiMeta[f.id].confidence ?? 1) < 0.6 ? ' warn' : '')}>
                            ✨{' '}
                            {aiMeta[f.id].empty
                              ? 'No answer found in your document.'
                              : `Matched${aiMeta[f.id].confidence !== undefined ? ` (${Math.round(aiMeta[f.id].confidence! * 100)}% sure)` : ''}.`}{' '}
                            {aiMeta[f.id].note}
                          </div>
                        )}
                        <div className="frow">
                          {status && <span className={'badge ' + status.cls}>{status.msg}</span>}
                          <span className="grow" />
                          <button
                            className="link"
                            onClick={(e) => {
                              e.stopPropagation();
                              pickTool('select');
                setDrawMode({ kind: 'append', fieldId: f.id });
                            }}
                          >
                            + area
                          </button>
                          {f.custom && (
                            <button
                              className="link danger"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFields((fs) => fs.filter((x) => x.id !== f.id));
                              }}
                            >
                              delete
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {!fields.length && <p className="hint">No answer areas yet. Use “Draw region” on the page preview.</p>}
                </div>
              </section>
            )}
          </>
        )}

        {/* ------------- style ------------- */}
        <section>
          <h2>{mode === 'blank' ? 2 : doc ? 3 : 2}. Handwriting</h2>
          <div className="row">
            <select value={family} onChange={(e) => setFamily(e.target.value)} style={{ fontFamily: `"${family}", cursive` }}>
              {fonts.map((f) => (
                <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}", cursive`, fontSize: 18 }}>
                  {f.family}
                </option>
              ))}
            </select>
            <label className="btn small" title="Use your own handwriting font (.ttf .otf .woff .woff2)">
              Own font
              <input
                type="file"
                accept=".ttf,.otf,.woff,.woff2"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void addFont(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          <button className="ghost" onClick={() => setShowMaker(true)}>
            ✍ Make a font from my handwriting…
          </button>
          <button className="ghost" onClick={() => setShowSymbols(true)}>
            ∑ Draw my own maths symbols…
          </button>
          {font.custom && (
            <div className="row">
              <span className="hint grow">Your font “{font.family}”</span>
              <button className="link" onClick={() => void downloadFont()}>
                Download .otf
              </button>
              <button className="link danger" onClick={() => void removeFont()}>
                Remove
              </button>
            </div>
          )}
          <div className="inks">
            {INKS.map((i) => (
              <button
                key={i.color}
                title={i.name}
                className={color === i.color ? 'ink on' : 'ink'}
                style={{ background: i.color }}
                onClick={() => setColor(i.color)}
              />
            ))}
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Custom colour" />
          </div>
          <Slider label="Size" min={8} max={32} step={0.5} value={size} onChange={setSize} fmt={(v) => `${v} pt`} />
          {!ruled && (
            <Slider label="Line spacing" min={1} max={2} step={0.05} value={lineSpacing} onChange={setLineSpacing} fmt={(v) => `${v.toFixed(2)}×`} />
          )}
          <Slider label="Messiness" min={0} max={2} step={0.05} value={jitter} onChange={setJitter} fmt={(v) => (v === 0 ? 'typed' : v.toFixed(2))} />
          <Slider label="Slant" min={-15} max={25} step={1} value={slant} onChange={setSlant} fmt={(v) => `${v}°`} />
          <Slider label="Letter spacing" min={-0.1} max={0.3} step={0.01} value={letterSpacing} onChange={setLetterSpacing} fmt={(v) => `${v.toFixed(2)} em`} />
          <Slider label="Word spacing" min={0.5} max={2.5} step={0.05} value={wordSpacing} onChange={setWordSpacing} fmt={(v) => `${v.toFixed(2)}×`} />
          <Slider label="Pen thickness" min={0} max={1.5} step={0.05} value={boldness} onChange={setBoldness} />
          <label className="check">
            <input type="checkbox" checked={mathMarkup} onChange={(e) => setMathMarkup(e.target.checked)} />
            Maths &amp; science writing (symbols, <code>x^2</code>, <code>\frac</code>, <code>\sqrt</code>, <code>\U…\E</code>)
          </label>
          {mathMarkup && (
            <>
              <label className="check sub">
                <input type="checkbox" checked={chem} onChange={(e) => setChem(e.target.checked)} />
                Chemical formulas: H2O → H₂O
              </label>
              <label className="check sub">
                <input type="checkbox" checked={fracs} onChange={(e) => setFracs(e.target.checked)} />
                Stack simple fractions: 1/2
              </label>
            </>
          )}
          <button className="ghost" onClick={() => setSeed((s) => s + 1)}>
            🎲 Re-roll handwriting variation
          </button>
        </section>

        {mode === 'blank' ? (
          <section>
            <h2>3. Paper</h2>
            <div className="row">
              <select value={paper.kind} onChange={(e) => setPaper({ ...paper, kind: e.target.value as Paper['kind'] })}>
                <option value="lined">Lined</option>
                <option value="blank">Blank</option>
                <option value="grid">Grid</option>
                <option value="dots">Dot grid</option>
              </select>
              <select value={paper.size} onChange={(e) => setPaper({ ...paper, size: e.target.value as Paper['size'] })}>
                <option value="a4">A4</option>
                <option value="letter">US Letter</option>
              </select>
              <input type="color" value={paper.color} onChange={(e) => setPaper({ ...paper, color: e.target.value })} title="Paper colour" />
            </div>
            {paper.kind !== 'blank' && (
              <Slider label="Line / grid spacing" min={16} max={40} step={1} value={paper.spacing} onChange={(v) => setPaper({ ...paper, spacing: v })} fmt={(v) => `${v} pt`} />
            )}
            <Slider label="Left margin" min={20} max={140} step={2} value={paper.marginLeft} onChange={(v) => setPaper({ ...paper, marginLeft: v })} fmt={(v) => `${v} pt`} />
            <Slider label="Top margin" min={20} max={140} step={2} value={paper.marginTop} onChange={(v) => setPaper({ ...paper, marginTop: v })} fmt={(v) => `${v} pt`} />
          </section>
        ) : (
          doc && (
            <section>
              <h2>4. Fitting</h2>
              <label className="check">
                <input type="checkbox" checked={autoFit} onChange={(e) => setAutoFit(e.target.checked)} />
                Shrink long answers to fit their space
              </label>
              <label className="check">
                <input type="checkbox" checked={showRegions} onChange={(e) => setShowRegions(e.target.checked)} />
                Show answer areas on the pages
              </label>
            </section>
          )
        )}

        {/* ------------- export ------------- */}
        <section className="export">
          <h2>{mode === 'blank' ? 4 : doc ? 5 : 3}. Save</h2>
          {anyOverflow && <div className="alert err">Some answers don’t fit their space. Enlarge the area, shorten the text, or lower the size.</div>}
          <label className="lbl">
            Format
            <select value={fmt} onChange={(e) => setFmt(e.target.value as Fmt)}>
              <option value="pdf">PDF (.pdf)</option>
              <option value="docx">Word document (.docx)</option>
              <option value="jpg">JPG / JPEG image (.jpg)</option>
              <option value="png">PNG image (.png)</option>
              <option value="webp">WebP image (.webp)</option>
            </select>
          </label>
          {fmt !== 'pdf' || mode === 'blank' || doc?.kind !== 'pdf' ? (
            <label className="lbl">
              Resolution
              <select value={res} onChange={(e) => setRes(+e.target.value)}>
                <option value={2}>Standard (144 dpi)</option>
                <option value={3}>High (216 dpi)</option>
                <option value={4}>Maximum (288 dpi)</option>
              </select>
            </label>
          ) : null}
          {(fmt === 'jpg' || fmt === 'webp') && (
            <label className="lbl">
              Image quality: {Math.round(quality * 100)}%
              <input type="range" min={0.5} max={1} step={0.01} value={quality} onChange={(e) => setQuality(+e.target.value)} />
            </label>
          )}
          <button className="primary" onClick={() => void saveFile()} disabled={!totalPages || !!busy}>
            ⬇ Download {fmt === 'jpg' ? 'JPG' : fmt.toUpperCase()}
            {(fmt === 'jpg' || fmt === 'png' || fmt === 'webp') && totalPages > 1 ? ` (${totalPages} pages, .zip)` : ''}
          </button>
          {fmt === 'docx' && (
            <p className="hint">Each page goes into Word as a full-page picture, so it looks exactly like the preview. The text is not editable in Word.</p>
          )}
          {(fmt === 'jpg' || fmt === 'png' || fmt === 'webp') && totalPages > 1 && (
            <p className="hint">Several pages are bundled into one ZIP. Use the “Save” button above a page to get just that page.</p>
          )}
          {fmt === 'pdf' && mode === 'doc' && doc?.kind === 'pdf' && (
            <p className="hint">The original PDF is kept as-is; the handwriting is added on top, so text stays sharp and selectable.</p>
          )}
        </section>
      </aside>

      <main className="stage">
        <div className="toolbar">
          <span>
            {totalPages ? `${totalPages} page${totalPages === 1 ? '' : 's'}` : ''}
          </span>
          {totalPages > 0 && (
            <>
              <div className="tools" role="group" aria-label="Editing tools">
                {(
                  [
                    ['select', '↖', 'Select', 'Move and resize answer areas'],
                    ['pen', '✎', 'Pen', 'Write by hand with mouse, finger or stylus'],
                    ['eraseWord', '▭', 'Erase word', 'Erase a whole word of the generated handwriting'],
                    ['eraseLetter', '▯', 'Erase letter', 'Erase single letters (drag to erase several)'],
                    ['erasePen', '⌫', 'Rub out pen', 'Remove your own pen strokes'],
                  ] as const
                ).map(([t, icon, label, tip]) => (
                  <button key={t} className={'tbtn' + (tool === t ? ' on' : '')} title={tip} onClick={() => pickTool(t)}>
                    {icon} {label}
                  </button>
                ))}
              </div>
              <button className="tbtn" onClick={undo} disabled={!ops.length} title="Undo (Ctrl+Z)">
                ↶ Undo
              </button>
              {anyErased && (
                <button className="tbtn" onClick={restoreErased}>
                  Restore erased
                </button>
              )}
              {penStrokes.length > 0 && (
                <button className="tbtn" onClick={clearPen}>
                  Clear pen
                </button>
              )}
              {tool === 'pen' && (
                <label className="zoom">
                  Thickness
                  <input type="range" min={0.6} max={3} step={0.1} value={penWidth} onChange={(e) => setPenWidth(+e.target.value)} />
                </label>
              )}
            </>
          )}          <span className="grow" />
          <label className="zoom">
            Zoom
            <input type="range" min={0.5} max={2.5} step={0.05} value={zoom} onChange={(e) => setZoom(+e.target.value)} />
            <b>{Math.round(zoom * 100)}%</b>
          </label>
        </div>
        {totalPages > 0 && tool !== 'select' && (
          <div className="toolhint">
            {tool === 'pen' && 'Pen: write with a mouse or stylus (fingers scroll the page). Erase generated words first, then write them in the gap.'}
            {tool === 'eraseWord' && 'Erase word: click or tap a word to erase it. The gap stays, so switch to Pen and write it yourself.'}
            {tool === 'eraseLetter' && 'Erase letter: click or drag across letters to erase them, then write the correction with the Pen.'}
            {tool === 'erasePen' && 'Rub out pen: drag over your own pen strokes to remove them.'}
          </div>
        )}
        <div className="pages">
          {busy && <div className="busy">{busy}</div>}
          {mode === 'doc' && !doc && (
            <div className="empty">
              <h3>Upload a document to write on</h3>
              <p>
                Choose a PDF or image. For PDFs the app finds each numbered question and the blank space below it, then writes the matching answer there.
              </p>
            </div>
          )}
          {computed.pages.map((pg, i) => (
            <PageView
              key={(mode === 'doc' ? doc?.name : 'blank') + ':' + i}
              index={i}
              width={pg.width}
              height={pg.height}
              zoom={zoom}
              renderScale={renderScale}
              drawBg={drawBg}
              drawInk={drawInkText}
              regions={mode === 'doc' ? (regionsByPage.get(i) ?? noRegions) : noRegions}
              showRegions={mode === 'doc' && tool === 'select' && (showRegions || !!drawMode)}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onRectChange={updateRect}
              onRectDelete={deleteRect}
              drawMode={!!drawMode}
              onDrawn={onDrawn}
              onDownloadPng={(n) => void savePage(n)}
              saveLabel={`Save `}
              tool={tool}
              strokes={strokesByPage.get(i) ?? noStrokes}
              penColor={style.color}
              penWidth={penWidth}
              onStroke={onStroke}
              onErase={onErase}
              onHover={onHover}
              highlight={hover && hover.page === i ? hover.boxes : noBoxes}
            />
          ))}
        </div>
      </main>
    </div>
  );
}
