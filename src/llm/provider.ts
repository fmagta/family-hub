// Common shape for AI providers. Every provider only returns tool calls or a short reply.

export interface LlmRequest {
  system: string;
  text: string;
  image?: { mimeType: string; base64: string };
}

export interface ToolCall {
  name: string;
  args: unknown;
}

export interface LlmResult {
  calls: ToolCall[];
  reply?: string;
  /** The upstream provider that actually served it, when the API says (OpenRouter does). */
  servedBy?: string;
}

export interface Provider {
  id: 'gemini' | 'openrouter' | 'groq';
  model: string;
  /** Short data-policy label shown in confirmations and AI_Log. */
  policy: string;
  /** True only when the provider promises not to train on or keep prompts. */
  private: boolean;
  call(req: LlmRequest): LlmResult;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
