/**
 * Minimal browser-side LLM clients. The API key is used only to call the provider you pick,
 * straight from this page (there is no server in between).
 */
export type ProviderId = 'anthropic' | 'openai' | 'gemini';

export interface AiConfig {
  provider: ProviderId;
  apiKey: string;
  model: string;
  /** only used by the OpenAI-compatible provider (OpenAI, OpenRouter, Ollama, LM Studio, ...) */
  baseUrl: string;
}

export const PROVIDERS: Record<ProviderId, { label: string; model: string; baseUrl: string; keyHelp: string }> = {
  anthropic: {
    label: 'Anthropic (Claude)',
    model: 'claude-sonnet-4-5',
    baseUrl: 'https://api.anthropic.com/v1',
    keyHelp: 'console.anthropic.com → API keys',
  },
  openai: {
    label: 'OpenAI-compatible (OpenAI, OpenRouter, Ollama…)',
    model: 'gpt-4o',
    baseUrl: 'https://api.openai.com/v1',
    keyHelp: 'platform.openai.com → API keys (leave empty for a local server)',
  },
  gemini: {
    label: 'Google (Gemini)',
    model: 'gemini-2.0-flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyHelp: 'aistudio.google.com → Get API key',
  },
};

async function check(res: Response, who: string) {
  if (res.ok) return res;
  let body = '';
  try {
    body = (await res.text()).slice(0, 400);
  } catch {
    /* ignore */
  }
  const hint =
    res.status === 401 || res.status === 403
      ? ' (check the API key)'
      : res.status === 404
        ? ' (check the model name / base URL)'
        : res.status === 429
          ? ' (rate limit or no credit)'
          : '';
  throw new Error(`${who} returned ${res.status}${hint}: ${body}`);
}

const trimUrl = (u: string) => u.replace(/\/+$/, '');

async function post(url: string, headers: Record<string, string>, body: unknown, who: string, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new Error(`Could not reach ${who}. Check your connection, the base URL, and that the service allows browser requests (CORS).`);
  }
  return (await check(res, who)).json();
}

/** Send a system + user prompt, get the model's text reply. */
export async function callLLM(cfg: AiConfig, system: string, user: string, signal?: AbortSignal, json = true): Promise<string> {
  if (cfg.provider === 'anthropic') {
    const j = await post(
      `${trimUrl(PROVIDERS.anthropic.baseUrl)}/messages`,
      {
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      { model: cfg.model, max_tokens: 8192, system, messages: [{ role: 'user', content: user }] },
      'Anthropic',
      signal,
    );
    const text = (j.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('');
    if (!text) throw new Error('Anthropic returned an empty reply.');
    return text;
  }
  if (cfg.provider === 'gemini') {
    const j = await post(
      `${trimUrl(PROVIDERS.gemini.baseUrl)}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
      {},
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: json ? { temperature: 0, responseMimeType: 'application/json' } : { temperature: 0 },
      },
      'Gemini',
      signal,
    );
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
    if (!text) throw new Error('Gemini returned an empty reply' + (j.promptFeedback?.blockReason ? ` (blocked: ${j.promptFeedback.blockReason})` : '.'));
    return text;
  }
  const base = trimUrl(cfg.baseUrl || PROVIDERS.openai.baseUrl);
  const official = /^https:\/\/api\.openai\.com\//.test(base);
  const j = await post(
    `${base}/chat/completions`,
    cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {},
    {
      model: cfg.model,
      ...(official && json ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    'The AI service',
    signal,
  );
  const text = j.choices?.[0]?.message?.content;
  if (!text) throw new Error('The AI service returned an empty reply.');
  return text;
}

/** Ask the provider which models this key can use (also works as a "test connection"). */
export async function listModels(cfg: AiConfig): Promise<string[]> {
  let res: Response;
  try {
    if (cfg.provider === 'anthropic') {
      res = await fetch(`${trimUrl(PROVIDERS.anthropic.baseUrl)}/models?limit=100`, {
        headers: {
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
      });
      const j = await (await check(res, 'Anthropic')).json();
      return (j.data ?? []).map((m: { id: string }) => m.id);
    }
    if (cfg.provider === 'gemini') {
      res = await fetch(`${trimUrl(PROVIDERS.gemini.baseUrl)}/models?pageSize=200&key=${encodeURIComponent(cfg.apiKey)}`);
      const j = await (await check(res, 'Gemini')).json();
      return (j.models ?? [])
        .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m: { name: string }) => m.name.replace(/^models\//, ''));
    }
    res = await fetch(`${trimUrl(cfg.baseUrl || PROVIDERS.openai.baseUrl)}/models`, {
      headers: cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {},
    });
    const j = await (await check(res, 'The AI service')).json();
    return (j.data ?? []).map((m: { id: string }) => m.id).sort();
  } catch (e) {
    if (e instanceof TypeError) throw new Error('Could not reach the AI service. Check your connection and base URL (the service must allow browser requests).');
    throw e;
  }
}
