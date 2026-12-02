import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  GUIDES,
  MAX_SAMPLES,
  VIEW,
  exportSymbolsJson,
  getCustomSymbol,
  getCustomSymbols,
  makeSample,
  mergeSymbols,
  parseSymbolsJson,
  setCustomSymbols,
  strokesToGlyphParts,
  subscribeSymbols,
  symbolsVersion,
  type CustomSymbol,
  type Pt,
  type SymbolSample,
} from '../lib/customSymbols';
import { replaceStoredSymbols } from '../lib/fontStore';
import { STROKES } from '../lib/strokes';
import { SYMBOL_SETS } from '../lib/symbolSets';
import { download } from '../lib/exporter';

const PX = 600; // canvas pixels per em
const CW = Math.round(VIEW.w * PX);
const CH = Math.round((VIEW.bottom - VIEW.top) * PX);

function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Pt[][], px: number, ox: number, oy: number, lw: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    if (!s.length) continue;
    ctx.beginPath();
    ctx.moveTo(ox + s[0][0] * px, oy + s[0][1] * px);
    if (s.length === 1) {
      ctx.arc(ox + s[0][0] * px, oy + s[0][1] * px, lw / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    for (let i = 1; i < s.length; i++) ctx.lineTo(ox + s[i][0] * px, oy + s[i][1] * px);
    ctx.stroke();
  }
  ctx.restore();
}

/** small picture of a saved sample, shown on the same baseline as the others */
function Thumb({ sample }: { sample: SymbolSample }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const px = 52;
    c.width = 72;
    c.height = 84;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    const oy = 62;
    ctx.strokeStyle = '#b9ccf5';
    ctx.beginPath();
    ctx.moveTo(0, oy);
    ctx.lineTo(c.width, oy);
    ctx.stroke();
    const parts = strokesToGlyphParts(sample.strokes);
    ctx.save();
    ctx.translate((c.width - sample.w * px) / 2, oy);
    ctx.scale(px, px);
    ctx.strokeStyle = '#1b3a8a';
    ctx.fillStyle = '#1b3a8a';
    ctx.lineWidth = 0.06;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (parts.d) ctx.stroke(new Path2D(parts.d));
    for (const [cx, cy, r] of parts.dots ?? []) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }, [sample]);
  return <canvas ref={ref} />;
}

export function SymbolMaker({ onClose, initial }: { onClose: () => void; initial?: string }) {
  useSyncExternalStore(subscribeSymbols, symbolsVersion);
  const [sel, setSel] = useState(initial ?? 'α');
  const [tab, setTab] = useState(0);
  const [strokes, setStrokes] = useState<Pt[][]>([]);
  const [msg, setMsg] = useState<{ kind: 'info' | 'err'; text: string } | null>(null);
  const [other, setOther] = useState('');
  const cvs = useRef<HTMLCanvasElement>(null);
  const live = useRef<Pt[] | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const symbol = getCustomSymbol(sel);
  const all = getCustomSymbols();
  const total = all.reduce((n, s) => n + s.samples.length, 0);

  const paint = () => {
    const c = cvs.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const oy = -VIEW.top * PX;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, CW, CH);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#7da0f0';
    ctx.beginPath();
    ctx.moveTo(0, oy);
    ctx.lineTo(CW, oy);
    ctx.stroke();
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = '#c9d4f7';
    for (const gy of [GUIDES.xHeight, GUIDES.cap]) {
      ctx.beginPath();
      ctx.moveTo(0, oy + gy * PX);
      ctx.lineTo(CW, oy + gy * PX);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = '#9aa8d8';
    ctx.font = '22px system-ui, sans-serif';
    ctx.fillText('baseline', 8, oy - 8);
    ctx.fillText('x-height', 8, oy + GUIDES.xHeight * PX - 8);
    ctx.fillText('capital height', 8, oy + GUIDES.cap * PX - 8);
    const ref = STROKES[sel];
    if (ref?.d) {
      ctx.save();
      ctx.translate((CW - ref.w * PX) / 2, oy);
      ctx.scale(PX, PX);
      ctx.strokeStyle = '#e3e6ef';
      ctx.lineWidth = 0.07;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(new Path2D(ref.d));
      for (const [cx, cy, r] of ref.dots ?? []) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#e3e6ef';
        ctx.fill();
      }
      ctx.restore();
    }
    const pen = Math.round(0.045 * PX);
    drawStrokes(ctx, strokesRef.current, PX, 0, oy, pen, '#1b3a8a');
    if (live.current) drawStrokes(ctx, [live.current], PX, 0, oy, pen, '#1b3a8a');
  };
  useEffect(paint, [strokes, sel]);

  const toEm = (e: React.PointerEvent): Pt => {
    const r = cvs.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * VIEW.w, VIEW.top + ((e.clientY - r.top) / r.height) * (VIEW.bottom - VIEW.top)];
  };
  const down = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    cvs.current!.setPointerCapture(e.pointerId);
    live.current = [toEm(e)];
    paint();
  };
  const move = (e: React.PointerEvent) => {
    const l = live.current;
    if (!l) return;
    const p = toEm(e);
    const q = l[l.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.005) return;
    l.push(p);
    paint();
  };
  const up = () => {
    const l = live.current;
    live.current = null;
    if (l) setStrokes((s) => [...s, l]);
  };

  const pick = (ch: string) => {
    setSel(ch);
    setStrokes([]);
    live.current = null;
    setMsg(null);
  };

  const persist = async (list: CustomSymbol[]) => {
    setCustomSymbols(list);
    try {
      await replaceStoredSymbols(list.filter((s) => s.samples.length));
    } catch {
      setMsg({ kind: 'err', text: 'Could not save to this browser (private mode?). Your symbols work for this visit only; use Export to keep them.' });
      return false;
    }
    return true;
  };

  const withSymbol = (ch: string, fn: (samples: SymbolSample[]) => SymbolSample[]): CustomSymbol[] => {
    const rest = getCustomSymbols().filter((s) => s.ch !== ch);
    const samples = fn(getCustomSymbol(ch)?.samples ?? []);
    return samples.length ? [...rest, { ch, samples }] : rest;
  };

  const save = async () => {
    const sample = makeSample(strokes);
    if (!sample) return setMsg({ kind: 'err', text: 'Draw the symbol first.' });
    const n = symbol?.samples.length ?? 0;
    if (n >= MAX_SAMPLES) return setMsg({ kind: 'err', text: `You can keep up to ${MAX_SAMPLES} versions of one symbol. Delete one first.` });
    const ok = await persist(withSymbol(sel, (s) => [...s, sample]));
    setStrokes([]);
    if (ok) setMsg({ kind: 'info', text: `Saved version ${n + 1} of “${sel}”. Draw it again slightly differently for a more natural look.` });
  };

  const removeSample = async (id: string) => {
    if (await persist(withSymbol(sel, (s) => s.filter((x) => x.id !== id)))) setMsg(null);
  };

  const removeSymbol = async () => {
    if (await persist(withSymbol(sel, () => []))) setMsg({ kind: 'info', text: `“${sel}” is back to the default drawing.` });
  };

  const removeAll = async () => {
    if (!window.confirm('Delete all of your hand-drawn symbols from this browser?')) return;
    if (await persist([])) setMsg({ kind: 'info', text: 'All of your symbols were removed.' });
  };

  const exportJson = () => {
    if (!all.length) return setMsg({ kind: 'err', text: 'Nothing to export yet.' });
    download(new Blob([exportSymbolsJson()], { type: 'application/json' }), 'my-handwriting-symbols.json');
  };

  const importJson = async (file: File) => {
    try {
      const incoming = parseSymbolsJson(await file.text());
      const before = getCustomSymbols().reduce((n, s) => n + s.samples.length, 0);
      const merged = mergeSymbols(getCustomSymbols(), incoming);
      const added = merged.reduce((n, s) => n + s.samples.length, 0) - before;
      const ok = await persist(merged);
      if (ok) setMsg({ kind: 'info', text: `Imported ${incoming.length} symbol${incoming.length === 1 ? '' : 's'}: ${added} new version${added === 1 ? '' : 's'} added.` });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const setOtherChar = (v: string) => {
    setOther(v);
    const ch = [...v.trim()][0];
    if (ch && !/\s/.test(ch)) pick(ch);
  };

  const group = SYMBOL_SETS[tab];
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal symmaker" role="dialog" aria-label="Draw your own symbols">
        <div className="modal-head">
          <h2>Draw your own maths symbols</h2>
          <button className="link" onClick={onClose}>
            Close ✕
          </button>
        </div>
        <p className="hint">
          Pick a symbol, draw it in the box with your mouse, finger or stylus, then save it. Save a few slightly different versions and the page uses them in turn, so repeated symbols don’t look stamped. Your drawings stay in this browser.
        </p>

        <div className="chips">
          {SYMBOL_SETS.map((g, i) => (
            <button key={g.name} className={'chip' + (i === tab ? ' on' : '')} onClick={() => setTab(i)}>
              {g.name}
            </button>
          ))}
        </div>
        <div className="symgrid">
          {[...group.chars].map((c) => {
            const n = getCustomSymbol(c)?.samples.length ?? 0;
            return (
              <button key={c} className={'sym' + (c === sel ? ' cur' : '') + (n ? ' mine' : '')} title={n ? `${n} saved` : 'Not drawn yet'} onClick={() => pick(c)}>
                {c}
                {n > 0 && <small>{n}</small>}
              </button>
            );
          })}
        </div>
        <label className="row">
          <span className="hint">Any other symbol or letter:</span>
          <input type="text" className="oneChar" value={other} maxLength={4} placeholder="e.g. ℝ" onChange={(e) => setOtherChar(e.target.value)} aria-label="Any other character" />
        </label>

        <div className="maker-main">
          <div className="maker-draw">
            <div className="maker-title">
              Drawing: <b className="big-sym">{sel}</b>
            </div>
            <canvas
              ref={cvs}
              className="drawpad"
              width={CW}
              height={CH}
              style={{ aspectRatio: `${CW} / ${CH}` }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              aria-label={`Drawing area for ${sel}`}
            />
            <div className="row">
              <button className="small" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length}>
                ↶ Undo stroke
              </button>
              <button className="small" onClick={() => setStrokes([])} disabled={!strokes.length}>
                Clear
              </button>
              <button className="primary small" onClick={() => void save()} disabled={!strokes.length}>
                Save this version
              </button>
            </div>
          </div>

          <div className="maker-saved">
            <div className="maker-title">
              Saved versions of “{sel}” ({symbol?.samples.length ?? 0}/{MAX_SAMPLES})
            </div>
            {symbol?.samples.length ? (
              <div className="samples">
                {symbol.samples.map((s, i) => (
                  <div key={s.id} className="sample">
                    <Thumb sample={s} />
                    <button className="link danger" onClick={() => void removeSample(s.id)} aria-label={`Delete version ${i + 1}`}>
                      delete
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="hint">Nothing saved yet, so “{sel}” is written with the app’s default drawing{STROKES[sel] ? '' : ' or your handwriting font'}.</p>
            )}
            {symbol && (
              <button className="link danger" onClick={() => void removeSymbol()}>
                Use the default for “{sel}” again
              </button>
            )}
          </div>
        </div>

        {msg && <div className={'alert ' + (msg.kind === 'err' ? 'err' : 'info')}>{msg.text}</div>}

        <div className="row backup">
          <b className="grow">
            {total} saved version{total === 1 ? '' : 's'} of {all.length} symbol{all.length === 1 ? '' : 's'}
          </b>
          <button className="small" onClick={exportJson} disabled={!all.length}>
            ⬇ Export JSON
          </button>
          <label className="btn small">
            Import JSON
            <input
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importJson(f);
                e.target.value = '';
              }}
            />
          </label>
          <button className="link danger" onClick={() => void removeAll()} disabled={!all.length}>
            Delete all
          </button>
        </div>
      </div>
    </div>
  );
}
