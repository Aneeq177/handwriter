import '@fontsource/caveat/latin-400.css';
import '@fontsource/homemade-apple/latin-400.css';
import '@fontsource/reenie-beanie/latin-400.css';
import '@fontsource/nanum-pen-script/latin-400.css';
import '@fontsource/shadows-into-light/latin-400.css';
import '@fontsource/indie-flower/latin-400.css';
import '@fontsource/patrick-hand/latin-400.css';
import '@fontsource/gloria-hallelujah/latin-400.css';
import '@fontsource/covered-by-your-grace/latin-400.css';
import '@fontsource/zeyada/latin-400.css';
import '@fontsource/handlee/latin-400.css';
import '@fontsource/kalam/latin-400.css';

export interface HandFont {
  family: string;
  /** multiplies the size slider so every font looks about equally big */
  adj: number;
  /** added by the user (uploaded file or generated from a handwriting sample) */
  custom?: boolean;
  /** kept in the browser's IndexedDB between sessions */
  stored?: boolean;
}

export const BUILTIN_FONTS: HandFont[] = [
  { family: 'Caveat', adj: 1.2 },
  { family: 'Kalam', adj: 1.0 },
  { family: 'Patrick Hand', adj: 1.05 },
  { family: 'Indie Flower', adj: 1.0 },
  { family: 'Handlee', adj: 1.0 },
  { family: 'Shadows Into Light', adj: 1.15 },
  { family: 'Reenie Beanie', adj: 1.5 },
  { family: 'Nanum Pen Script', adj: 1.35 },
  { family: 'Zeyada', adj: 1.4 },
  { family: 'Covered By Your Grace', adj: 1.25 },
  { family: 'Gloria Hallelujah', adj: 0.85 },
  { family: 'Homemade Apple', adj: 0.8 },
];

const registered = new Map<string, FontFace>();

/** Make font bytes usable by the canvas / CSS under `family` (replaces an earlier font with that name). */
export async function registerFontData(family: string, data: ArrayBuffer) {
  const old = registered.get(family);
  if (old) document.fonts.delete(old);
  const face = new FontFace(family, data.slice(0));
  await face.load();
  document.fonts.add(face);
  registered.set(family, face);
}

export function unregisterFont(family: string) {
  const face = registered.get(family);
  if (face) document.fonts.delete(face);
  registered.delete(family);
}

/** Register a user supplied font file (ttf / otf / woff / woff2). */
export async function loadCustomFont(file: File): Promise<{ font: HandFont; data: ArrayBuffer }> {
  const family = 'Custom ' + file.name.replace(/\.[^.]+$/, '').replace(/[^\w ]+/g, ' ').trim();
  const data = await file.arrayBuffer();
  await registerFontData(family, data);
  return { font: { family, adj: 1, custom: true, stored: true }, data };
}
