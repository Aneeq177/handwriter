/**
 * Turns the way people type science and maths into the markup the handwriting engine draws.
 *
 *   LaTeX-style      \alpha \Delta \leq \rightarrow \frac{a}{b} \sqrt{x+1} \vec{F} \bar{x} \hat{n} \sum \int ...
 *   plain-text       <= >= != +- -> => <=> ~= sqrt(x+1) x^2 x^-1 e^(-t) Fe^3+ SO4^2- x_i a_10
 *   unicode          x² H₂O µ Ω √2 ⟶
 *   chemistry        H2O -> H_{2}O, Ca(OH)2, C6H12O6, 2H2 + O2 -> 2H2O (only real element symbols)
 *   simple fractions 1/2 -> stacked
 *
 * The output uses only: Unicode symbols, ^{..} _{..}, \frac{..}{..}, \sqrt{..}, \vec{..}, \bar{..}, \hat{..} and \U..\E.
 */

export interface MathOptions {
  /** H2O -> H_{2}O (default on) */
  chem?: boolean;
  /** 1/2 -> stacked fraction (default on) */
  fracs?: boolean;
}

const TEX: Record<string, string> = {
  // greek
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', eta: 'η', theta: 'θ', vartheta: 'θ',
  kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', pi: 'π', varpi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ',
  chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  // operators / relations
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', sim: '~', propto: '∝', infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫',
  therefore: '∴', because: '∵', angle: '∠', perp: '⊥', parallel: '∥', circ: '°', degree: '°', prime: '′',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', lvert: '|', rvert: '|', Vert: '‖', lVert: '‖', rVert: '‖',
  ldots: '…', dots: '…', cdots: '…',
  // arrows
  to: '→', rightarrow: '→', longrightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', implies: '⇒',
  Leftrightarrow: '⇔', iff: '⇔', rightleftharpoons: '⇌', uparrow: '↑', downarrow: '↓',
  // spacing
  quad: '  ', qquad: '    ',
};

const SUP: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁺': '+', '⁻': '-', '⁼': '=', '⁽': '(', '⁾': ')', 'ⁿ': 'n',
};
const SUB: Record<string, string> = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  '₊': '+', '₋': '-', '₌': '=', '₍': '(', '₎': ')',
};

const ELEMENTS = new Set(
  'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm'.split(' '),
);
const DIATOMIC = new Set(['H2', 'N2', 'O2', 'F2', 'Cl2', 'Br2', 'I2', 'P4', 'S8']);

/** index just after the bracket matching the one at `open`, or -1 */
function matching(s: string, open: number, o: string, c: string): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (s[k] === o) depth++;
    else if (s[k] === c && --depth === 0) return k + 1;
  }
  return -1;
}

/** sqrt(...) and √(...) / √x  ->  \sqrt{...} */
function radicals(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; ) {
    const rest = s.slice(i);
    const m = /^(?:sqrt|√)\s*\(/.exec(rest);
    if (m && (m[0].startsWith('√') || !/[A-Za-z]/.test(s[i - 1] ?? ''))) {
      const open = i + m[0].length - 1;
      const end = matching(s, open, '(', ')');
      if (end > 0) {
        out += `\\sqrt{${radicals(s.slice(open + 1, end - 1))}}`;
        i = end;
        continue;
      }
    }
    const n = /^√\s*([A-Za-z0-9.]+)/.exec(rest);
    if (n) {
      out += `\\sqrt{${n[1]}}`;
      i += n[0].length;
      continue;
    }
    out += s[i];
    i++;
  }
  return out;
}

function chemistry(s: string): string {
  const re = /(?<![A-Za-z0-9\\^_{}])(\d*)((?:(?:[A-Z][a-z]?|\((?:[A-Z][a-z]?\d*)+\))\d*)+)(?![A-Za-z0-9])/g;
  return s.replace(re, (m, coef: string, body: string) => {
    if (!/\d/.test(body)) return m;
    const atoms = [...body.matchAll(/([A-Z][a-z]?|\([^)]*\))(\d*)/g)];
    const symbols = atoms.flatMap((a) => (a[1].startsWith('(') ? [...a[1].matchAll(/[A-Z][a-z]?/g)].map((x) => x[0]) : [a[1]]));
    if (!symbols.every((x) => ELEMENTS.has(x))) return m;
    if (atoms.length < 2 && !DIATOMIC.has(body)) return m;
    return coef + atoms.map((a) => a[1] + (a[2] ? `_{${a[2]}}` : '')).join('');
  });
}

export function normalizeMath(text: string, opts: MathOptions = {}): string {
  let s = text;

  /* 1. unicode */
  s = s
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ]+/g, (m) => `^{${[...m].map((c) => SUP[c]).join('')}}`)
    .replace(/[₀-₉₊₋₌₍₎]+/g, (m) => `_{${[...m].map((c) => SUB[c]).join('')}}`)
    .replace(/\u00B5/g, '\u03BC')
    .replace(/\u2126/g, '\u03A9')
    .replace(/⟶|⟹/g, (c) => (c === '⟶' ? '→' : '⇒'))
    .replace(/⇄/g, '⇌');

  /* 2. LaTeX-style commands */
  if (s.includes('\\') || s.includes('$')) {
    // $x^2$ and $$..$$ (only when it really looks like maths, so "$5 and $6" is left alone)
    s = s.replace(/\${1,2}([^$\n]+?)\${1,2}/g, (m, inner: string) => (/[\\^_{}=]/.test(inner) ? inner : m));
    s = s
      .replace(/\^\s*\{?\s*\\circ\s*\}?/g, '°')
      .replace(/\\(?:text|textrm|mathrm|mathbf|mathit|mathsf|textbf|textit|mathbb|mathcal|operatorname|boldsymbol)\s*\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:left|right|bigl|bigr|big|Big|Bigg|bigg)(?![A-Za-z])\s*/g, '')
      .replace(/\\[,;:! ]/g, ' ')
      .replace(/\\%/g, '%')
      .replace(/\\(?:dfrac|tfrac)(?![A-Za-z])/g, '\\frac')
      .replace(/\\([A-Za-z]+)(?![A-Za-z])/g, (m, name: string) => TEX[name] ?? m);
  }

  /* 3. plain-text shortcuts */
  s = s
    .replace(/<=>/g, '⇌')
    .replace(/<->/g, '↔')
    .replace(/-{1,2}>/g, '→')
    .replace(/=>/g, '⇒')
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/!=/g, '≠')
    .replace(/\+-/g, '±')
    .replace(/~=/g, '≈');
  s = radicals(s);

  /* 4. exponents and subscripts written loosely */
  s = s
    .replace(/\^\(([^()\n]{1,14})\)/g, '^{$1}')
    .replace(/\^(-\d+|\d+[+-](?![\dA-Za-z])|[+-](?![\dA-Za-z]))/g, '^{$1}')
    .replace(/\^([A-Za-z])(?![A-Za-z{])/g, '^{$1}')
    .replace(/(?<=[A-Za-z0-9)\]])_(\d+|[A-Za-z])(?![A-Za-z{])/g, '_{$1}');

  /* 5. chemistry */
  if (opts.chem !== false) {
    s = chemistry(s);
    // simple ions: Ca2+ Fe3+ Cl-
    s = s.replace(/(?<![A-Za-z0-9\\^_{}])([A-Z][a-z]?)([2-4])([+-])(?![\dA-Za-z])/g, (m, el: string, n: string, sign: string) =>
      ELEMENTS.has(el) ? `${el}^{${n}${sign}}` : m,
    );
  }

  /* 6. stacked fractions for plain numbers */
  if (opts.fracs !== false) {
    s = s.replace(/(?<![\w/.\\^_{}])(\d{1,3})\/(\d{1,3})(?![\w/.])/g, '\\frac{$1}{$2}');
  }
  return s;
}
