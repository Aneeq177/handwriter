import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { CELL_H, CELL_W, extractCells, loadSamplePages, register, type Cell, type Registration, type SamplePage } from '../lib/fontmaker/extract';
import { CHARS, makeTemplatePdf, PAGES, WRITE } from '../lib/fontmaker/template';
import { buildFont } from '../lib/fontmaker/trace';
import { download } from '../lib/exporter';
import { BUILTIN_FONTS, registerFontData, type HandFont } from '../lib/fonts';
import { saveFont } from '../lib/fontStore';

interface Props {
  onClose: () => void;
  onCreated: (font: HandFont) => void;
  existing: string[];
}

function Thumb({ cell, label }: { cell: Cell | undefined; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const S = 3; // downscale factor
    const w = Math.floor(CELL_W / S);
    const h = Math.floor(CELL_H / S);
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b9ccf5';
    ctx.beginPath();
    ctx.moveTo(0, (WRITE.baseline * 4) / S);
    ctx.lineTo(w, (WRITE.baseline * 4) / S);
    ctx.stroke();
    if (cell?.mask) {
      const img = ctx.getImageData(0, 0, w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let n = 0;
          for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) n += cell.mask[(y * S + dy) * CELL_W + x * S + dx];
          if (n) {
            const a = n / (S * S);
            const i = (y * w + x) * 4;
            img.data[i] = img.data[i] * (1 - a) + 20 * a;
            img.data[i + 1] = img.data[i + 1] * (1 - a) + 20 * a;
            img.data[i + 2] = img.data[i + 2] * (1 - a) + 40 * a;
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    }
  }, [cell]);
  return (
    <div className={'thumb' + (cell?.mask ? '' : ' missing')} title={cell?.mask ? label : `${label}: nothing found`}>
      <canvas ref={ref} />
      <span>{label}</span>
    </div>
  );
}

export function FontMaker({ onClose, onCreated, existing }: Props) {
  const [pages, setPages] = useState<SamplePage[] | null>(null);
  const [regs, setRegs] = useState<Registration[]>([]);
  const [sens, setSens] = useState(0.66);
  const dSens = useDeferredValue(sens);
  const [name, setName] = useState('My Handwriting');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onFiles = async (files: File[]) => {
    if (!files.length) return;
    setError(null);
    setBusy('Reading your sample…');
    try {
      const ps = await loadSamplePages(files);
      if (!ps.length) throw new Error('No pages found in that file.');
      await new Promise((r) => setTimeout(r, 30));
      const rs = ps.map((p, i) => register(p, i));
      setPages(ps);
      setRegs(rs);
    } catch (e) {
      console.error(e);
      setError(`Could not read that file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const cells = useMemo(() => {
    const all: (Cell | undefined)[] = new Array(CHARS.length).fill(undefined);
    if (!pages) return all;
    pages.forEach((p, i) => {
      if (i >= regs.length) return;
      for (const c of extractCells(p, regs[i], dSens)) all[c.index] = c;
    });
    return all;
  }, [pages, regs, dSens]);

  const found = cells.filter((c) => c?.mask).length;
  const missing = CHARS.filter((_, i) => !cells[i]?.mask);
  const attempted = pages ? Array.from(new Set(regs.map((r) => r.pageIndex))) : [];
  const unaligned = regs.filter((r) => !r.aligned).length;

  const create = async () => {
    setError(null);
    setBusy('Building your font…');
    try {
      await new Promise((r) => setTimeout(r, 30));
      let family = name.trim() || 'My Handwriting';
      if (BUILTIN_FONTS.some((f) => f.family === family)) family += ' (mine)';
      const data = buildFont(cells.filter((c): c is Cell => !!c), family);
      await registerFontData(family, data);
      try {
        await saveFont({ family, adj: 1.2, data });
      } catch {
        /* storage may be unavailable (private mode); the font still works this session */
      }
      onCreated({ family, adj: 1.2, custom: true, stored: true });
      onClose();
    } catch (e) {
      console.error(e);
      setError(`Could not build the font: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Create a font from your handwriting">
        <div className="modal-head">
          <h2>Make a font from your handwriting</h2>
          <button className="link" onClick={onClose}>
            Close ✕
          </button>
        </div>

        <ol className="steps">
          <li>
            <b>Get the template.</b> A {PAGES}-page sheet with a box for every letter, digit and symbol.
            <div>
              <button
                className="ghost small"
                onClick={async () => download(await makeTemplatePdf(), 'handwriting-template.pdf')}
              >
                ⬇ Download template PDF
              </button>
            </div>
          </li>
          <li>
            <b>Write in it.</b> Print it and use a dark pen, or write on a tablet/stylus app. One character per box, sitting on the blue line; lowercase should reach about the dashed line.
          </li>
          <li>
            <b>Send it back.</b> Upload the filled PDF, or a scan / photo of each page (flat, well lit, all four black corner squares visible). Both pages can be in one file or separate files.
            <label className="drop compact">
              <input
                type="file"
                multiple
                accept="application/pdf,image/*"
                onChange={(e) => {
                  void onFiles([...(e.target.files ?? [])]);
                  e.target.value = '';
                }}
              />
              <b>{pages ? 'Choose different file(s)' : 'Choose your filled template'}</b>
              <span>{pages ? `${pages.length} page${pages.length === 1 ? '' : 's'} read` : 'PDF, PNG or JPG'}</span>
            </label>
          </li>
        </ol>

        {busy && <div className="alert info">{busy}</div>}
        {error && <div className="alert err">{error}</div>}

        {pages && (
          <>
            <div className="alert info">
              {attempted.length < PAGES && `Only template page ${attempted.map((p) => p + 1).join(' & ')} found. Add the other page to cover all characters. `}
              {unaligned > 0
                ? `⚠ Couldn't find the corner squares on ${unaligned} page(s), so the picture is assumed to be exactly the template page. Crop tightly or retake the photo if letters look cut off.`
                : '✓ Pages aligned using the corner squares.'}
            </div>

            <label className="slider">
              <span>
                Ink sensitivity<b>{sens.toFixed(2)}</b>
              </span>
              <input type="range" min={0.45} max={0.85} step={0.01} value={sens} onChange={(e) => setSens(+e.target.value)} />
              <small className="hint">Raise it for pencil / faint pen. Lower it if the blue guide lines or paper texture show up.</small>
            </label>

            <div className="thumbs">
              {CHARS.map((ch, i) => (
                <Thumb key={i} cell={cells[i]} label={ch} />
              ))}
            </div>

            <p className="hint">
              {found} of {CHARS.length} characters found.
              {missing.length > 0 && missing.length < 60 && (
                <>
                  {' '}
                  Missing: <code>{missing.join(' ')}</code> (these fall back to a default handwriting font).
                </>
              )}
            </p>

            <div className="row">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Font name"
                aria-label="Font name"
              />
              <button className="primary" disabled={!found || !!busy} onClick={() => void create()}>
                {existing.includes(name.trim()) ? 'Replace font' : 'Create font'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
