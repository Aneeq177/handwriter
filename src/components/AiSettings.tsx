import { useEffect, useState } from 'react';
import { listModels, PROVIDERS, type AiConfig, type ProviderId } from '../lib/ai/providers';

interface Saved {
  provider: ProviderId;
  models: Partial<Record<ProviderId, string>>;
  baseUrl: string;
  remember: boolean;
  keys: Partial<Record<ProviderId, string>>;
}

const LS = 'handwriter-ai-v1';

function loadSaved(): Saved {
  const base: Saved = { provider: 'anthropic', models: {}, baseUrl: PROVIDERS.openai.baseUrl, remember: false, keys: {} };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(LS) ?? '{}') };
  } catch {
    return base;
  }
}

export interface AiState {
  cfg: AiConfig;
  ready: boolean;
  saved: Saved;
  keys: Partial<Record<ProviderId, string>>;
  setKeys: React.Dispatch<React.SetStateAction<Partial<Record<ProviderId, string>>>>;
  upd: (p: Partial<Saved>) => void;
  models: string[];
  setModels: (m: string[]) => void;
}

/** Provider / key / model choice, shared by every AI feature in the app. */
export function useAiState(): AiState {
  const [saved, setSaved] = useState<Saved>(loadSaved);
  const [keys, setKeys] = useState<Partial<Record<ProviderId, string>>>(saved.remember ? saved.keys : {});
  const [models, setModels] = useState<string[]>([]);

  const provider = saved.provider;
  const apiKey = keys[provider] ?? '';
  const model = saved.models[provider] ?? PROVIDERS[provider].model;
  const cfg: AiConfig = { provider, apiKey, model, baseUrl: saved.baseUrl };
  const keyOptional = provider === 'openai' && !/^https:\/\/api\.openai\.com\//.test(saved.baseUrl);
  const ready = (!!apiKey || keyOptional) && !!model.trim();

  // persist settings (the key only if the user ticked "remember")
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify({ ...saved, keys: saved.remember ? keys : {} }));
    } catch {
      /* storage unavailable */
    }
  }, [saved, keys]);

  const upd = (p: Partial<Saved>) => setSaved((s) => ({ ...s, ...p }));
  return { cfg, ready, saved, keys, setKeys, upd, models, setModels };
}

export function AiSettings({ ai, what }: { ai: AiState; what: string }) {
  const { cfg, ready, saved, setKeys, upd, models, setModels } = ai;
  const { provider, apiKey, model } = cfg;
  const keyOptional = provider === 'openai' && !/^https:\/\/api\.openai\.com\//.test(saved.baseUrl);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const connect = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const list = await listModels(cfg);
      setModels(list);
      const hasModel = list.includes(model);
      setStatus({
        kind: 'ok',
        msg: `Connected. ${list.length} models available.` + (hasModel ? '' : ` “${model}” is not in the list: pick one from the model box.`),
      });
    } catch (e) {
      setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <details open={!ready}>
      <summary>
        AI settings {ready ? <span className="badge ok">ready</span> : <span className="badge warn">needs an API key</span>}
      </summary>
      <label className="lbl">
        Provider
        <select
          value={provider}
          onChange={(e) => {
            upd({ provider: e.target.value as ProviderId });
            setModels([]);
            setStatus(null);
          }}
        >
          {(Object.keys(PROVIDERS) as ProviderId[]).map((p) => (
            <option key={p} value={p}>
              {PROVIDERS[p].label}
            </option>
          ))}
        </select>
      </label>
      {provider === 'openai' && (
        <label className="lbl">
          Base URL
          <input type="text" value={saved.baseUrl} onChange={(e) => upd({ baseUrl: e.target.value })} spellCheck={false} />
        </label>
      )}
      <label className="lbl">
        API key <span className="hint">({PROVIDERS[provider].keyHelp})</span>
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setKeys((k) => ({ ...k, [provider]: e.target.value }))}
          placeholder={keyOptional ? '(optional for local servers)' : 'paste your key'}
        />
      </label>
      <label className="lbl">
        Model
        <input
          type="text"
          list="ai-models"
          value={model}
          spellCheck={false}
          onChange={(e) => upd({ models: { ...saved.models, [provider]: e.target.value } })}
        />
        <datalist id="ai-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      <label className="check">
        <input type="checkbox" checked={saved.remember} onChange={(e) => upd({ remember: e.target.checked })} />
        Remember the key in this browser
      </label>
      <div className="row">
        <button className="ghost small" onClick={() => void connect()} disabled={!ready || busy}>
          {busy ? 'Checking…' : 'Test connection / list models'}
        </button>
      </div>
      {status && <div className={'alert ' + (status.kind === 'err' ? 'err' : 'info')}>{status.msg}</div>}
      <p className="hint">
        Your key stays in this browser and is sent only to the provider you choose. {what} is sent to that provider; nothing else is.
      </p>
    </details>
  );
}
