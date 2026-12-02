import { useRef, useState } from 'react';
import { readAnswerFile } from '../lib/ai/readDoc';
import { aiRewrite, REWRITE_PRESETS } from '../lib/ai/rewrite';
import { AiSettings, type AiState } from './AiSettings';

interface Props {
  ai: AiState;
  /** the text currently in the page box */
  text: string;
  onResult: (text: string) => void;
  canUndo: boolean;
  onUndo: () => void;
}

export function BlankAiPanel({ ai, text, onResult, canUndo, onUndo }: Props) {
  const { cfg, ready } = ai;
  const [open, setOpen] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [sheet, setSheet] = useState<{ name: string; text: string } | null>(null);
  const [sheetNote, setSheetNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'err' | 'info'; msg: string } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const attach = async (file: File) => {
    setSheetNote(null);
    try {
      const r = await readAnswerFile(file);
      if (!r.text.trim()) throw new Error('No text found in it.');
      setSheet({ name: file.name, text: r.text });
      setSheetNote(r.warning ?? null);
    } catch (e) {
      setSheet(null);
      setSheetNote(`Could not read ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const run = async () => {
    abort.current = new AbortController();
    setBusy(true);
    setStatus(null);
    try {
      const out = await aiRewrite(cfg, { text, instructions, questionSheet: sheet?.text }, abort.current.signal);
      onResult(out);
      setStatus({ kind: 'info', msg: 'Done. The text above has been rewritten. Check it before saving, or Undo.' });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') setStatus({ kind: 'info', msg: 'Cancelled.' });
      else setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai">
      <h3>
        <button className="link" style={{ font: 'inherit', fontWeight: 600 }} onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} ✨ Tidy with AI
        </button>
      </h3>
      {!open ? (
        <p className="hint">Tell the AI what to write, such as only question numbers and working, and optionally attach your question sheet.</p>
      ) : (
        <>
          <p className="hint">
            The AI edits the text above following your instructions. It only selects and tidies what you typed; it never solves or adds anything.
          </p>
          <label className="lbl">
            Instructions
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Only write the question number and the working. No headings or extra details."
            />
          </label>
          <div className="chips">
            {REWRITE_PRESETS.map((p) => (
              <button key={p.label} className="chip" onClick={() => setInstructions(p.text)}>
                {p.label}
              </button>
            ))}
          </div>

          <div className="row">
            <label className="btn small" title="Optional. Used only as context, never copied onto the page unless you ask.">
              {sheet ? 'Replace question sheet' : 'Attach question sheet (optional)'}
              <input
                type="file"
                hidden
                accept=".docx,.pdf,.txt,.md,.markdown,text/plain,application/pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void attach(f);
                  e.target.value = '';
                }}
              />
            </label>
            <span className="grow" />
            {sheet && (
              <button className="link" onClick={() => setSheet(null)}>
                remove
              </button>
            )}
          </div>
          {sheet && <p className="hint">Using “{sheet.name}” for context.</p>}
          {sheetNote && <p className="hint">{sheetNote}</p>}

          <AiSettings ai={ai} what={`Your text${sheet ? ', the question sheet' : ''} and instructions`} />

          {status && <div className={'alert ' + (status.kind === 'err' ? 'err' : 'info')}>{status.msg}</div>}
          <div className="row">
            <button className="primary grow" disabled={!ready || !text.trim() || busy} onClick={() => void run()}>
              {busy ? 'Rewriting…' : '✨ Rewrite my text'}
            </button>
            {busy && (
              <button className="ghost" onClick={() => abort.current?.abort()}>
                Cancel
              </button>
            )}
            {canUndo && !busy && (
              <button className="ghost" onClick={onUndo}>
                Undo
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
