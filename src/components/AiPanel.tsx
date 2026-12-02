import { useRef, useState } from 'react';
import { aiFill, type AiFillResult } from '../lib/ai/fill';
import { readAnswerFile } from '../lib/ai/readDoc';
import type { Field } from '../lib/questions';
import { AiSettings, type AiState } from './AiSettings';

interface Props {
  ai: AiState;
  fields: Field[];
  onResult: (r: AiFillResult) => void;
  canUndo: boolean;
  onUndo: () => void;
}

export function AiPanel({ ai, fields, onResult, canUndo, onUndo }: Props) {
  const { cfg, ready } = ai;
  const [studentText, setStudentText] = useState('');
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: 'err' | 'info'; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const onFile = async (file: File) => {
    setFileNote(null);
    try {
      const r = await readAnswerFile(file);
      setStudentText(r.text);
      setFileNote(`Loaded ${file.name}.` + (r.warning ? ' ' + r.warning : ''));
    } catch (e) {
      setFileNote(`Could not read ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const run = async () => {
    const qs = fields.map((f) => ({ id: f.id, label: f.label, text: f.text }));
    abort.current = new AbortController();
    setBusy(true);
    setStatus(null);
    try {
      const r = await aiFill(cfg, qs, studentText, abort.current.signal);
      onResult(r);
      setStatus(null);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') setStatus({ kind: 'info', msg: 'Cancelled.' });
      else setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai">
      <h3>✨ Fill from my typed answers</h3>
      <p className="hint">
        Paste or upload your typed answer sheet, with any headings, numbering and extra text. The AI finds your answer to each worksheet question and writes
        only that (no titles, no copied questions, nothing invented).
      </p>

      <textarea
        rows={6}
        value={studentText}
        onChange={(e) => setStudentText(e.target.value)}
        placeholder={'Paste your typed answers here, e.g.\n\nAssignment 3 – Graph Theory\nAlex Kim\n\nProblem 1: How many edges…\nSolution: A tree with n vertices…'}
      />
      <div className="row">
        <label className="btn small">
          Upload .docx / .pdf / .txt
          <input
            type="file"
            hidden
            accept=".docx,.pdf,.txt,.md,.markdown,text/plain,application/pdf"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = '';
            }}
          />
        </label>
        <span className="grow" />
        {studentText && (
          <button className="link" onClick={() => setStudentText('')}>
            clear
          </button>
        )}
      </div>
      {fileNote && <p className="hint">{fileNote}</p>}

      <AiSettings ai={ai} what="The worksheet’s question text and your typed answers" />

      {status && <div className={'alert ' + (status.kind === 'err' ? 'err' : 'info')}>{status.msg}</div>}

      <div className="row">
        <button
          className="primary grow"
          disabled={!ready || !studentText.trim() || !fields.length || busy}
          onClick={() => void run()}
          title={!fields.length ? 'No answer areas on the worksheet yet' : undefined}
        >
          {busy ? 'Reading your answers…' : '✨ Fill the worksheet'}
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
      {!fields.length && <p className="hint">The worksheet needs answer areas first (detected automatically for PDFs, or draw them).</p>}
    </div>
  );
}
