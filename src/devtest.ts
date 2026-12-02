/** Dev-only helpers (not bundled in production): fake a scanned, filled-in handwriting template. */
import { ensureFont } from './lib/handwriting';
import { loadPdf } from './lib/sourceDoc';
import { CHARS, makeTemplatePdf, PAGES, PER_PAGE, WRITE, writeOrigin } from './lib/fontmaker/template';

export async function makeFilledSample(family = 'Caveat', size = 52, rotateDeg = 1.5): Promise<File[]> {
  await ensureFont(family);
  const doc = await loadPdf(new File([await makeTemplatePdf()], 't.pdf', { type: 'application/pdf' }));
  const files: File[] = [];
  for (let p = 0; p < PAGES; p++) {
    const c = document.createElement('canvas');
    await doc.renderBg(p, c, 3);
    const ctx = c.getContext('2d')!;
    ctx.scale(3, 3);
    ctx.font = `${size}px "${family}"`;
    ctx.fillStyle = '#16213f';
    ctx.textAlign = 'center';
    for (let i = p * PER_PAGE; i < Math.min(CHARS.length, (p + 1) * PER_PAGE); i++) {
      const o = writeOrigin(i);
      ctx.fillText(CHARS[i], o.x + WRITE.w / 2 + (Math.random() - 0.5) * 8, o.y + WRITE.baseline + (Math.random() - 0.5) * 3);
    }
    // pretend to be a slightly rotated, shrunk phone photo on a grey desk
    const out = document.createElement('canvas');
    out.width = 1500;
    out.height = 1900;
    const o2 = out.getContext('2d')!;
    o2.fillStyle = '#6a6a6a';
    o2.fillRect(0, 0, out.width, out.height);
    o2.translate(out.width / 2, out.height / 2);
    o2.rotate((rotateDeg * Math.PI) / 180);
    const k = 0.8;
    o2.drawImage(c, (-c.width * k) / 2, (-c.height * k) / 2, c.width * k, c.height * k);
    const blob: Blob = await new Promise((r) => out.toBlob((b) => r(b!), 'image/jpeg', 0.85));
    files.push(new File([blob], `filled-p${p + 1}.jpg`, { type: 'image/jpeg' }));
  }
  doc.destroy();
  return files;
}
