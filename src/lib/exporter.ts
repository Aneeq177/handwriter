import { PDFDocument } from 'pdf-lib';
import type { SourceDoc } from './sourceDoc';

export interface ExportSource {
  doc: SourceDoc | null;
  pages: { width: number; height: number }[];
  /** paint the page background (paper / PDF page / image) into the canvas at `scale` px per pt */
  drawBg: (canvas: HTMLCanvasElement, page: number, scale: number) => Promise<void>;
  /** paint the ink; ctx is already scaled to points */
  drawInk: (ctx: CanvasRenderingContext2D, page: number) => void;
  hasInk: (page: number) => boolean;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('canvas export failed'))), type, q));

function inkCanvas(src: ExportSource, page: number, scale: number) {
  const { width, height } = src.pages[page];
  const c = document.createElement('canvas');
  c.width = Math.ceil(width * scale);
  c.height = Math.ceil(height * scale);
  const ctx = c.getContext('2d')!;
  ctx.scale(c.width / width, c.height / height);
  src.drawInk(ctx, page);
  return c;
}

export async function compositeCanvas(src: ExportSource, page: number, scale: number) {
  const c = document.createElement('canvas');
  await src.drawBg(c, page, scale);
  const ctx = c.getContext('2d')!;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0); // drawBg may have left its own scale on the context
  ctx.scale(c.width / src.pages[page].width, c.height / src.pages[page].height);
  src.drawInk(ctx, page);
  ctx.restore();
  return c;
}

export async function exportPng(src: ExportSource, page: number, scale = 3) {
  return toBlob(await compositeCanvas(src, page, scale), 'image/png');
}

export async function exportPdf(src: ExportSource, scale = 3): Promise<Blob> {
  const { doc } = src;
  const canOverlay = doc?.kind === 'pdf' && !!doc.bytes && doc.pages.every((p) => p.rotation === 0);
  if (canOverlay) {
    try {
      const pdf = await PDFDocument.load(doc!.bytes!, { ignoreEncryption: true });
      const pages = pdf.getPages();
      for (let i = 0; i < pages.length; i++) {
        if (!src.hasInk(i)) continue;
        const png = await toBlob(inkCanvas(src, i, scale), 'image/png');
        const img = await pdf.embedPng(new Uint8Array(await png.arrayBuffer()));
        const cb = pages[i].getCropBox();
        pages[i].drawImage(img, { x: cb.x, y: cb.y, width: cb.width, height: cb.height });
      }
      // pages added after the original document (e.g. blank answer pages)
      for (let i = pages.length; i < src.pages.length; i++) {
        const { width, height } = src.pages[i];
        const jpg = await toBlob(await compositeCanvas(src, i, scale), 'image/jpeg', 0.93);
        const img = await pdf.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
        pdf.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
      }
      const out = await pdf.save();
      return new Blob([out as BlobPart], { type: 'application/pdf' });
    } catch (e) {
      console.warn('Overlay export failed, falling back to rasterised export', e);
    }
  }
  // blank paper, images, rotated or odd PDFs: rasterise every page
  const pdf = await PDFDocument.create();
  for (let i = 0; i < src.pages.length; i++) {
    const { width, height } = src.pages[i];
    const jpg = await toBlob(await compositeCanvas(src, i, scale), 'image/jpeg', 0.93);
    const img = await pdf.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const page = pdf.addPage([width, height]);
    page.drawImage(img, { x: 0, y: 0, width, height });
  }
  const out = await pdf.save();
  return new Blob([out as BlobPart], { type: 'application/pdf' });
}

/* ------------------------------------------------------------------ */
/* other formats                                                       */
/* ------------------------------------------------------------------ */

export type ImageType = 'image/png' | 'image/jpeg' | 'image/webp';

export async function exportImage(src: ExportSource, page: number, type: ImageType, quality: number, scale = 3) {
  return toBlob(await compositeCanvas(src, page, scale), type, quality);
}

/** every page as an image, zipped */
export async function exportZip(src: ExportSource, type: ImageType, ext: string, quality: number, scale = 3) {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  for (let i = 0; i < src.pages.length; i++) {
    zip.file(`page-${String(i + 1).padStart(2, '0')}.${ext}`, await exportImage(src, i, type, quality, scale));
  }
  return zip.generateAsync({ type: 'blob' });
}

/**
 * Word document: one page per page, the finished page (paper, original document, handwriting) placed
 * edge to edge behind an empty paragraph, so it opens looking exactly like the preview.
 */
export async function exportDocx(src: ExportSource, scale = 3): Promise<Blob> {
  const d = await import('docx');
  const sections = [];
  for (let i = 0; i < src.pages.length; i++) {
    const { width, height } = src.pages[i];
    const jpg = await toBlob(await compositeCanvas(src, i, scale), 'image/jpeg', 0.92);
    const data = new Uint8Array(await jpg.arrayBuffer());
    const px = 96 / 72; // docx sizes images in CSS pixels
    sections.push({
      properties: {
        page: {
          size: { width: Math.round(width * 20), height: Math.round(height * 20) },
          margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0, gutter: 0 },
        },
      },
      children: [
        new d.Paragraph({
          spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' },
          children: [
            new d.ImageRun({
              type: 'jpg',
              data,
              transformation: { width: width * px, height: height * px },
              floating: {
                horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, offset: 0 },
                verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, offset: 0 },
                behindDocument: true,
                allowOverlap: true,
                wrap: { type: d.TextWrappingType.NONE },
              },
            }),
          ],
        }),
      ],
    });
  }
  const doc = new d.Document({ creator: 'Handwriter', title: 'Handwritten document', sections });
  return d.Packer.toBlob(doc);
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
