import type { Http } from '../platform';
import { TOOL_SCHEMAS } from './tools';
import { ProviderError, type LlmRequest, type LlmResult, type Provider } from './provider';

const ENDPOINTS = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
};

export function openAiCompatProvider(id: 'openrouter' | 'groq', http: Http, key: string, model: string): Provider {
  const free = model.endsWith(':free');
  return {
    id,
    model,
    policy: id === 'openrouter'
      ? free ? 'OpenRouter free model: the provider may log or train on it' : 'OpenRouter: depends on the provider'
      : 'Groq: see Groq data policy',
    private: false,
    call(req: LlmRequest): LlmResult {
      const content = req.image
        ? [{ type: 'text', text: req.text }, { type: 'image_url', image_url: { url: `data:${req.image.mimeType};base64,${req.image.base64}` } }]
        : req.text;
      const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
      if (id === 'openrouter') headers['X-Title'] = 'Family Hub';
      const res = http.fetch(ENDPOINTS[id], {
        method: 'post',
        headers,
        json: {
          model,
          temperature: 0,
          messages: [{ role: 'system', content: req.system }, { role: 'user', content }],
          tools: TOOL_SCHEMAS.map((t) => ({ type: 'function', function: t })),
          tool_choice: 'auto',
        },
      });
      if (res.status !== 200) throw new ProviderError(`${id} ${res.status}: ${res.text.slice(0, 200)}`, res.status);
      const body = JSON.parse(res.text);
      const msg = body?.choices?.[0]?.message ?? {};
      const out: LlmResult = { calls: [] };
      for (const c of msg.tool_calls ?? []) {
        let args: unknown = {};
        try {
          args = typeof c.function?.arguments === 'string' ? JSON.parse(c.function.arguments) : (c.function?.arguments ?? {});
        } catch {
          continue;
        }
        out.calls.push({ name: c.function?.name, args });
      }
      if (typeof msg.content === 'string' && msg.content.trim()) out.reply = msg.content.trim();
      if (typeof body?.provider === 'string') out.servedBy = body.provider;
      return out;
    },
  };
}
