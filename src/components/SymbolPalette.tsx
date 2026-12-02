import { useEffect, useRef, useState } from 'react';

interface Item {
  /** text inserted */
  ins: string;
  /** what the button shows (defaults to `ins`) */
  show?: string;
  /** move the caret this many characters back from the end of the insertion (to land inside braces) */
  back?: number;
  tip?: string;
}

const s = (chars: string): Item[] => [...chars].map((c) => ({ ins: c }));

const GROUPS: { name: string; items: Item[] }[] = [
  {
    name: 'Structure',
    items: [
      { ins: '^{}', back: 1, show: 'xⁿ', tip: 'Superscript (power). Also typed as x^2' },
      { ins: '_{}', back: 1, show: 'xₙ', tip: 'Subscript. Also typed as x_1' },
      { ins: '\\frac{}{}', back: 3, show: 'a⁄b', tip: 'Stacked fraction: \\frac{top}{bottom}' },
      { ins: '\\sqrt{}', back: 1, show: '√‾', tip: 'Square root with a roof: \\sqrt{x+1} or sqrt(x+1)' },
      { ins: '\\vec{}', back: 1, show: 'v⃗', tip: 'Vector arrow: \\vec{F}' },
      { ins: '\\bar{}', back: 1, show: 'x̄', tip: 'Bar / mean: \\bar{x}' },
      { ins: '\\hat{}', back: 1, show: 'n̂', tip: 'Hat / unit vector: \\hat{n}' },
      { ins: '°', tip: 'Degree' },
      { ins: '\\U\\E', back: 2, show: 'U̲', tip: 'Underline: \\U text \\E' },
    ],
  },
  { name: 'Greek', items: s('αβγδεηθκλμνπρστφχψωΓΔΘΛΠΣΦΨΩ') },
  { name: 'Operators', items: s('±∓×÷·≤≥≠≈≡∞∑∏∫∂∇√∴∵∠⊥∥′″') },
  { name: 'Sets & logic', items: s('∈∉⊂⊆∪∩∅∀∃') },
  { name: 'Arrows', items: s('→←↔⇒⇔⇌↑↓') },
];

/**
 * Click a symbol to put it into the text box you were last typing in.
 * Works with any textarea marked `data-math`.
 */
export function SymbolPalette() {
  const last = useRef<HTMLTextAreaElement | null>(null);
  const [tab, setTab] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof HTMLTextAreaElement && t.dataset.math !== undefined) last.current = t;
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);

  const insert = (it: Item) => {
    const el = last.current;
    if (!el || !document.contains(el)) {
      setMsg('Click inside an answer box first, then pick a symbol.');
      return;
    }
    setMsg(null);
    const a = el.selectionStart ?? el.value.length;
    const b = el.selectionEnd ?? a;
    const next = el.value.slice(0, a) + it.ins + el.value.slice(b);
    // go through the native setter so React's onChange sees it
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const pos = a + it.ins.length - (it.back ?? 0);
    el.focus();
    el.setSelectionRange(pos, pos);
  };

  return (
    <details className="palette">
      <summary>∑ Symbols for maths &amp; science</summary>
      <div className="chips">
        {GROUPS.map((g, i) => (
          <button key={g.name} className={'chip' + (i === tab ? ' on' : '')} onClick={() => setTab(i)}>
            {g.name}
          </button>
        ))}
      </div>
      <div className="symgrid">
        {GROUPS[tab].items.map((it) => (
          <button
            key={it.ins}
            className="sym"
            title={it.tip ?? it.ins}
            // keep the caret in the text box
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(it)}
          >
            {it.show ?? it.ins}
          </button>
        ))}
      </div>
      {msg && <p className="hint">{msg}</p>}
      <p className="hint">
        You can also type them: <code>x^2</code> <code>x_1</code> <code>\alpha</code> <code>\frac{'{a}{b}'}</code> <code>sqrt(x+1)</code> <code>&lt;=</code> <code>-&gt;</code> <code>H2O</code> <code>1/2</code>
      </p>
    </details>
  );
}
