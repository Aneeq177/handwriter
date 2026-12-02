/** Freehand pen strokes the user draws on a page (to fill the gaps left by erased handwriting). */

/** one point: x, y in page points, p = pen pressure 0..1 */
export type Pt = [number, number, number];

export interface Stroke {
  page: number;
  color: string;
  /** nominal line width in pt */
  width: number;
  pts: Pt[];
}

const widthAt = (s: Stroke, p: number) => s.width * (0.55 + 0.9 * p);

/** Smooth, pressure-aware stroke. The context must already be scaled to points. */
export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  const pts = s.pts;
  if (!pts.length) return;
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (pts.length < 3) {
    const [x, y, p] = pts[0];
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(x, y, widthAt(s, p) / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.lineWidth = widthAt(s, (p + pts[1][2]) / 2);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  // quadratic curves through the midpoints, drawn segment by segment so the width can follow the pressure
  let prevMid: [number, number] = [pts[0][0], pts[0][1]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1] ?? pts[i];
    const mid: [number, number] = i + 1 < pts.length ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : [a[0], a[1]];
    ctx.lineWidth = widthAt(s, a[2]);
    ctx.beginPath();
    ctx.moveTo(prevMid[0], prevMid[1]);
    ctx.quadraticCurveTo(a[0], a[1], mid[0], mid[1]);
    ctx.stroke();
    prevMid = mid;
  }
  ctx.restore();
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[], page: number) {
  for (const s of strokes) if (s.page === page) drawStroke(ctx, s);
}

/** does any part of the stroke come within r points of (x, y)? */
export function strokeNear(s: Stroke, x: number, y: number, r: number): boolean {
  const rr = (r + s.width) * (r + s.width);
  const pts = s.pts;
  for (let i = 0; i < pts.length; i++) {
    const [px, py] = pts[i];
    if ((px - x) ** 2 + (py - y) ** 2 <= rr) return true;
    if (i > 0) {
      // closest point on the segment
      const [ax, ay] = pts[i - 1];
      const dx = px - ax;
      const dy = py - ay;
      const len2 = dx * dx + dy * dy;
      if (len2 > 0) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
        if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= rr) return true;
      }
    }
  }
  return false;
}
