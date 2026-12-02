import { useEffect, useRef, useState } from 'react';
import type { PageRect } from '../lib/handwriting';
import { drawStroke, drawStrokes, type Stroke } from '../lib/pen';

export type Tool = 'select' | 'pen' | 'eraseWord' | 'eraseLetter' | 'erasePen';

export interface RegionBox {
  fieldId: string;
  rectIdx: number;
  rect: PageRect;
  label: string;
  problem: boolean;
}

interface Props {
  index: number;
  width: number;
  height: number;
  zoom: number;
  renderScale: number;
  drawBg: (canvas: HTMLCanvasElement, page: number, scale: number) => Promise<void>;
  drawInk: (ctx: CanvasRenderingContext2D, page: number) => void;
  regions: RegionBox[];
  showRegions: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRectChange: (fieldId: string, rectIdx: number, rect: PageRect) => void;
  onRectDelete: (fieldId: string, rectIdx: number) => void;
  drawMode: boolean;
  onDrawn: (rect: PageRect) => void;
  onDownloadPng: (page: number) => void;
  saveLabel: string;
  tool: Tool;
  /** the user's own pen strokes on this page */
  strokes: readonly Stroke[];
  penColor: string;
  penWidth: number;
  onStroke: (s: Stroke) => void;
  /** erase tools: pointer pressed / dragged at (x, y) in page points */
  onErase: (page: number, x: number, y: number, begin: boolean) => void;
  /** erase tools: pointer hovering (null when it leaves the page) */
  onHover: (page: number, x: number | null, y: number | null) => void;
  /** boxes to highlight (what a click would erase) */
  highlight: { x: number; y: number; w: number; h: number }[];
}

type Drag =
  | { kind: 'move' | 'resize'; box: RegionBox; sx: number; sy: number; orig: PageRect }
  | { kind: 'draw'; sx: number; sy: number; x: number; y: number; w: number; h: number };

/** set once a stylus has touched any page: from then on finger taps cannot erase (palm rejection) */
let stylusSeen = false;
/** a finger tap (not a drag) counts as a deliberate tap */
const TAP_MAX_MOVE = 10;
const TAP_MAX_MS = 600;

export function PageView(p: Props) {
  const { index, width, height, zoom } = p;
  const wrapRef = useRef<HTMLDivElement>(null);
  const liveId = useRef<number | null>(null);
  const eraseId = useRef<number | null>(null);
  const tap = useRef<{ id: number; cx: number; cy: number; t: number } | null>(null);
  const stylusActive = p.tool === 'pen' || p.tool === 'eraseWord' || p.tool === 'eraseLetter' || p.tool === 'erasePen' || p.drawMode;
  const stylusActiveRef = useRef(stylusActive);
  stylusActiveRef.current = stylusActive;

  // Fingers scroll the page (touch-action pan), but a stylus must draw instead of scrolling the page.
  // Browsers that report touchType 'stylus' let us cancel the native pan for just those touches.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const stop = (ev: TouchEvent) => {
      if (!stylusActiveRef.current || !ev.cancelable) return;
      for (const t of Array.from(ev.changedTouches)) {
        if ((t as Touch & { touchType?: string }).touchType === 'stylus') {
          ev.preventDefault();
          return;
        }
      }
    };
    el.addEventListener('touchstart', stop, { passive: false });
    el.addEventListener('touchmove', stop, { passive: false });
    return () => {
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('touchmove', stop);
    };
  }, []);
  const bgRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const penRef = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const erasing = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const token = useRef(0);
  const [visible, setVisible] = useState(index < 2);
  const [drag, setDrag] = useState<Drag | null>(null);

  // only keep bitmaps for pages that are (nearly) on screen
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // background (paper / pdf page / image)
  useEffect(() => {
    const t = ++token.current;
    const bg = bgRef.current;
    if (!bg) return;
    if (!visible) {
      bg.width = bg.height = 1;
      return;
    }
    queue.current = queue.current.then(async () => {
      if (t !== token.current || !bgRef.current) return;
      try {
        const off = document.createElement('canvas');
        await p.drawBg(off, index, p.renderScale);
        if (t !== token.current || !bgRef.current) return;
        const c = bgRef.current;
        c.width = off.width;
        c.height = off.height;
        c.getContext('2d')!.drawImage(off, 0, 0);
      } catch (e) {
        console.error('page render failed', e);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.drawBg, index, p.renderScale, visible]);

  // ink
  useEffect(() => {
    const c = inkRef.current;
    if (!c) return;
    if (!visible) {
      c.width = c.height = 1;
      return;
    }
    c.width = Math.ceil(width * p.renderScale);
    c.height = Math.ceil(height * p.renderScale);
    const ctx = c.getContext('2d')!;
    ctx.scale(c.width / width, c.height / height);
    p.drawInk(ctx, index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.drawInk, index, width, height, p.renderScale, visible]);

  // the user's own pen strokes
  useEffect(() => {
    const c = penRef.current;
    if (!c) return;
    if (!visible) {
      c.width = c.height = 1;
      return;
    }
    c.width = Math.ceil(width * p.renderScale);
    c.height = Math.ceil(height * p.renderScale);
    const ctx = c.getContext('2d')!;
    ctx.scale(c.width / width, c.height / height);
    drawStrokes(ctx, p.strokes, index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.strokes, index, width, height, p.renderScale, visible]);

  /* ---------- region interaction ---------- */
  const pt = (e: React.PointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };
  const clampRect = (r: PageRect): PageRect => {
    const w = Math.min(Math.max(r.w, 24), width);
    const h = Math.min(Math.max(r.h, 14), height);
    return { ...r, w, h, x: Math.min(Math.max(r.x, 0), width - w), y: Math.min(Math.max(r.y, 0), height - h) };
  };

  const onBoxDown = (e: React.PointerEvent, box: RegionBox, kind: 'move' | 'resize') => {
    e.stopPropagation();
    e.preventDefault();
    p.onSelect(box.fieldId);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const q = pt(e);
    setDrag({ kind, box, sx: q.x, sy: q.y, orig: box.rect });
  };

  const penPoint = (q: { x: number; y: number }, e: { pointerType: string; pressure: number }): Stroke['pts'][number] => [q.x, q.y, e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5];
  const isErase = p.tool === 'eraseWord' || p.tool === 'eraseLetter' || p.tool === 'erasePen';

  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'pen') stylusSeen = true;
    if (tap.current && tap.current.id === e.pointerId) {
      if (Math.hypot(e.clientX - tap.current.cx, e.clientY - tap.current.cy) > TAP_MAX_MOVE) tap.current = null;
      return;
    }
    if (live.current && e.pointerId !== liveId.current) return;
    if (isErase && e.pointerType === 'touch') return;
    if (erasing.current && e.pointerId !== eraseId.current) return;
    if (live.current) {
      const ctx = penRef.current?.getContext('2d');
      const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
      const list = evs.length ? evs : [e.nativeEvent as PointerEvent];
      for (const ev of list) {
        const q = pt(ev as unknown as React.PointerEvent);
        const last = live.current.pts[live.current.pts.length - 1];
        if (Math.hypot(q.x - last[0], q.y - last[1]) < 0.35) continue;
        live.current.pts.push(penPoint(q, ev));
      }
      if (ctx) {
        ctx.save();
        ctx.scale(penRef.current!.width / width, penRef.current!.height / height);
        drawStroke(ctx, { ...live.current, pts: live.current.pts.slice(-4) });
        ctx.restore();
      }
      return;
    }
    if (isErase) {
      const q = pt(e);
      if (erasing.current) p.onErase(index, q.x, q.y, false);
      else p.onHover(index, q.x, q.y);
      return;
    }
    if (!drag) return;
    const q = pt(e);
    if (drag.kind === 'draw') {
      setDrag({
        ...drag,
        x: Math.min(drag.sx, q.x),
        y: Math.min(drag.sy, q.y),
        w: Math.abs(q.x - drag.sx),
        h: Math.abs(q.y - drag.sy),
      });
    } else {
      const dx = q.x - drag.sx;
      const dy = q.y - drag.sy;
      const o = drag.orig;
      const next =
        drag.kind === 'move'
          ? clampRect({ ...o, x: o.x + dx, y: o.y + dy })
          : clampRect({ ...o, w: o.w + dx, h: o.h + dy });
      p.onRectChange(drag.box.fieldId, drag.box.rectIdx, next);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const t = tap.current;
    if (t && t.id === e.pointerId) {
      tap.current = null;
      if (e.type === 'pointerup' && Date.now() - t.t <= TAP_MAX_MS && Math.hypot(e.clientX - t.cx, e.clientY - t.cy) <= TAP_MAX_MOVE) {
        const q = pt(e);
        p.onErase(index, q.x, q.y, true);
      }
      return;
    }
    if (live.current) {
      if (e.pointerId !== liveId.current) return;
      const s = live.current;
      live.current = null;
      liveId.current = null;
      p.onStroke(s);
      return;
    }
    if (erasing.current) {
      if (e.pointerId !== eraseId.current) return;
      erasing.current = false;
      eraseId.current = null;
      return;
    }
    if (drag?.kind === 'draw' && drag.w > 20 && drag.h > 12) {
      p.onDrawn({ page: index, x: drag.x, y: drag.y, w: drag.w, h: drag.h });
    }
    setDrag(null);
  };

  const startDraw = (e: React.PointerEvent) => {
    if (e.pointerType === 'pen') stylusSeen = true;
    if (p.tool === 'pen') {
      // fingers and palms never draw; they just scroll the page
      if (e.pointerType !== 'pen' && e.pointerType !== 'mouse') return;
      if (live.current) return;
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      liveId.current = e.pointerId;
      const q = pt(e);
      live.current = { page: index, color: p.penColor, width: p.penWidth, pts: [penPoint(q, e)] };
      const ctx = penRef.current?.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(penRef.current!.width / width, penRef.current!.height / height);
        drawStroke(ctx, live.current);
        ctx.restore();
      }
      return;
    }
    if (isErase) {
      if (e.pointerType === 'touch') {
        // a finger tap erases on release; a finger drag scrolls instead. Ignored once a stylus is in use (palm).
        if (!stylusSeen && !tap.current) tap.current = { id: e.pointerId, cx: e.clientX, cy: e.clientY, t: Date.now() };
        return;
      }
      if (erasing.current) return;
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      erasing.current = true;
      eraseId.current = e.pointerId;
      const q = pt(e);
      p.onErase(index, q.x, q.y, true);
      return;
    }
    if (!p.drawMode) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const q = pt(e);
    setDrag({ kind: 'draw', sx: q.x, sy: q.y, x: q.x, y: q.y, w: 0, h: 0 });
  };

  return (
    <div className="page-block" data-page={index}>
      <div className="page-head">
        <span>Page {index + 1}</span>
        <button className="link" onClick={() => p.onDownloadPng(index)}>
          {p.saveLabel}
        </button>
      </div>
      <div
        ref={wrapRef}
        className={'page' + (p.drawMode ? ' drawing' : '') + (p.tool === 'pen' ? ' tool-pen' : isErase ? ' tool-erase' : '')}
        style={{ width: width * zoom, height: height * zoom }}
        onPointerDown={startDraw}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => isErase && p.onHover(index, null, null)}
      >
        <canvas ref={bgRef} className="layer" />
        <canvas ref={inkRef} className="layer inklayer" />
        <canvas ref={penRef} className="layer penlayer" />
        {p.highlight.map((h, i) => (
          <div key={i} className="hl" style={{ left: h.x * zoom, top: h.y * zoom, width: h.w * zoom, height: h.h * zoom }} />
        ))}
        {p.showRegions &&
          p.regions.map((b) => {
            const sel = b.fieldId === p.selectedId;
            return (
              <div
                key={b.fieldId + ':' + b.rectIdx}
                className={'region' + (sel ? ' sel' : '') + (b.problem ? ' bad' : '')}
                style={{ left: b.rect.x * zoom, top: b.rect.y * zoom, width: b.rect.w * zoom, height: b.rect.h * zoom }}
                onPointerDown={(e) => !p.drawMode && onBoxDown(e, b, 'move')}
              >
                <span className="tag">{b.label}</span>
                {sel && (
                  <>
                    <button
                      className="x"
                      title="Remove this area"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => p.onRectDelete(b.fieldId, b.rectIdx)}
                    >
                      ×
                    </button>
                    <div className="grip" onPointerDown={(e) => onBoxDown(e, b, 'resize')} />
                  </>
                )}
              </div>
            );
          })}
        {drag?.kind === 'draw' && (
          <div
            className="region sel draft"
            style={{ left: drag.x * zoom, top: drag.y * zoom, width: drag.w * zoom, height: drag.h * zoom }}
          />
        )}
      </div>
    </div>
  );
}
