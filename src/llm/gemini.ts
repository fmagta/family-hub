import type { Http } from '../platform';
import { TOOL_SCHEMAS } from './tools';
import { ProviderError, type LlmRequest, type LlmResult, type Provider } from './provider';

// Gemini's function declarations use OpenAPI-style upper-case type names.
function toGeminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(toGeminiSchema);
  if (!s || typeof s !== 'object') return s;
  return Object.fromEntries(
    Object.entries(s).map(([k, v]) => [k, k === 'type' && typeof v === 'string' ? v.toUpperCase() : toGeminiSchema(v)]),
  );
}

export function geminiProvider(http: Http, key: string, model: string, tier: 'free' | 'paid'): Provider {
  return {
    id: 'gemini',
    model,
    policy: tier === 'paid' ? 'Gemini paid key: not used to improve Google products' : 'Gemini free tier: Google may use it to improve products',
    private: tier === 'paid',
    call(req: LlmRequest): LlmResult {
      const parts: unknown[] = [{ text: req.text }];
      if (req.image) parts.push({ inline_data: { mime_type: req.image.mimeType, data: req.image.base64 } });
      const res = http.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'post',
        headers: { 'x-goog-api-key': key },
        json: {
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts }],
          tools: [{ functionDeclarations: TOOL_SCHEMAS.map((t) => ({ ...t, parameters: toGeminiSchema(t.parameters) })) }],
          toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
          generationConfig: { temperature: 0 },
        },
      });
      if (res.status !== 200) throw new ProviderError(`gemini ${res.status}: ${res.text.slice(0, 200)}`, res.status);
      const body = JSON.parse(res.text);
      const out: LlmResult = { calls: [] };
      for (const p of body?.candidates?.[0]?.content?.parts ?? []) {
        if (p.functionCall) out.calls.push({ name: p.functionCall.name, args: p.functionCall.args ?? {} });
        else if (typeof p.text === 'string' && p.text.trim()) out.reply = ((out.reply ?? '') + p.text).trim();
      }
      return out;
    },
  };
}
