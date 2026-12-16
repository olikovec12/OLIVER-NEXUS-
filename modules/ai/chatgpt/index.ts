import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import {
  normalizeMessages,
  type AIChatRequest,
  type AIChatResponse,
  type AIProvider,
  type AIUsage,
} from "../types.ts";

/** Minimal response shape used from fetch, so tests can inject a fake. */
export interface OpenAIHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export type OpenAIFetch = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<OpenAIHttpResponse>;

export interface ChatGPTProviderOptions {
  /** API key. Never hard-code it; use the OPENAI_API_KEY environment variable. */
  readonly apiKey?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Default model, for example gpt-4o-mini. */
  readonly model?: string;
  readonly baseUrl?: string;
  readonly organization?: string;
  readonly fetchImpl?: OpenAIFetch;
  readonly timeoutMs?: number;
  readonly logger?: Logger;
}

const PROVIDER_ID = "chatgpt";
export const DEFAULT_CHATGPT_MODEL = "gpt-4o-mini";

/** Integration for the real OpenAI Chat Completions API. */
export class ChatGPTProvider implements AIProvider {
  readonly id = PROVIDER_ID;
  readonly defaultModel: string;
  readonly #apiKey: string | undefined;
  readonly #baseUrl: string;
  readonly #organization: string | undefined;
  readonly #fetch: OpenAIFetch;
  readonly #timeoutMs: number;
  readonly #logger: Logger | undefined;
  #connected = false;

  constructor(options: ChatGPTProviderOptions = {}) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "ChatGPT provider options must be an object");
    }
    const env = options.env ?? process.env;
    const rawKey = options.apiKey ?? env.OPENAI_API_KEY;
    if (rawKey !== undefined && typeof rawKey !== "string") {
      throw new NexusError("AI_INVALID_OPTION", "apiKey must be a string", { details: { field: "apiKey" } });
    }
    this.#apiKey = typeof rawKey === "string" && rawKey.trim().length > 0 ? rawKey.trim() : undefined;
    const base = options.baseUrl ?? "https://api.openai.com/v1";
    let parsed: URL;
    try {
      parsed = new URL(base);
    } catch {
      throw new NexusError("AI_INVALID_OPTION", "baseUrl must be a valid URL", { details: { field: "baseUrl" } });
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new NexusError("AI_INVALID_OPTION", "baseUrl must use http or https", { details: { field: "baseUrl" } });
    }
    this.#baseUrl = base.replace(/\/+$/, "");
    const model = options.model ?? env.OPENAI_MODEL ?? DEFAULT_CHATGPT_MODEL;
    if (typeof model !== "string" || model.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "model must be a non-empty string", { details: { field: "model" } });
    }
    this.defaultModel = model.trim();
    if (options.organization !== undefined && (typeof options.organization !== "string" || options.organization.length === 0)) {
      throw new NexusError("AI_INVALID_OPTION", "organization must be a non-empty string", { details: { field: "organization" } });
    }
    this.#organization = options.organization;
    const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as OpenAIFetch);
    if (typeof fetchImpl !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "fetchImpl must be a function", { details: { field: "fetchImpl" } });
    }
    this.#fetch = fetchImpl;
    const timeoutMs = options.timeoutMs ?? 60_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new NexusError("AI_INVALID_OPTION", "timeoutMs must be a positive number", { details: { field: "timeoutMs" } });
    }
    this.#timeoutMs = timeoutMs;
    this.#logger = options.logger;
  }

  isConnected(): boolean {
    return this.#connected;
  }

  async connect(): Promise<void> {
    if (this.#apiKey === undefined) {
      throw new NexusError("AI_NOT_CONFIGURED", "OpenAI API key is missing; set OPENAI_API_KEY or the apiKey option", {
        details: { provider: PROVIDER_ID },
      });
    }
    await this.listModels();
    this.#connected = true;
  }

  disconnect(): void {
    this.#connected = false;
  }

  async listModels(): Promise<string[]> {
    const data = await this.#request<{ data?: Array<{ id?: unknown }> }>("GET", "/models");
    if (!Array.isArray(data?.data)) {
      throw new NexusError("AI_RESPONSE_INVALID", "OpenAI returned an invalid model list", { details: { provider: PROVIDER_ID } });
    }
    return data.data
      .map((item) => (typeof item?.id === "string" ? item.id : ""))
      .filter((id) => id.length > 0)
      .sort();
  }

  async chat(request: AIChatRequest): Promise<AIChatResponse> {
    const { messages, system } = normalizeMessages(request);
    const value = request as unknown as Record<string, unknown>;
    const modelInput = value.model === undefined ? this.defaultModel : value.model;
    if (typeof modelInput !== "string" || modelInput.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "model must be a non-empty string", { details: { field: "model" } });
    }
    const model = modelInput.trim();
    const body: Record<string, unknown> = {
      model,
      messages: [
        ...(system === undefined ? [] : [{ role: "system", content: system }]),
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
    };
    if (value.temperature !== undefined) {
      if (typeof value.temperature !== "number" || !Number.isFinite(value.temperature) || value.temperature < 0 || value.temperature > 2) {
        throw new NexusError("AI_INVALID_OPTION", "temperature must be a number between 0 and 2", { details: { field: "temperature" } });
      }
      body.temperature = value.temperature;
    }
    if (value.maxTokens !== undefined) {
      if (typeof value.maxTokens !== "number" || !Number.isInteger(value.maxTokens) || value.maxTokens <= 0) {
        throw new NexusError("AI_INVALID_OPTION", "maxTokens must be a positive integer", { details: { field: "maxTokens" } });
      }
      body.max_tokens = value.maxTokens;
    }
    const data = await this.#request<{
      model?: unknown;
      choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
    }>("POST", "/chat/completions", body);
    const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
    const content = choice?.message?.content;
    if (typeof content !== "string") {
      throw new NexusError("AI_RESPONSE_INVALID", "OpenAI returned no message content", { details: { provider: PROVIDER_ID, model } });
    }
    let usage: AIUsage | null = null;
    if (data?.usage !== undefined && data.usage !== null) {
      const promptTokens = Number(data.usage.prompt_tokens ?? 0);
      const completionTokens = Number(data.usage.completion_tokens ?? 0);
      const totalTokens = Number(data.usage.total_tokens ?? promptTokens + completionTokens);
      usage = {
        promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
        completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
        totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
      };
    }
    return {
      provider: PROVIDER_ID,
      model: typeof data?.model === "string" && data.model.length > 0 ? data.model : model,
      content,
      finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
      usage,
    };
  }

  async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (this.#apiKey === undefined) {
      throw new NexusError("AI_NOT_CONFIGURED", "OpenAI API key is missing; set OPENAI_API_KEY or the apiKey option", {
        details: { provider: PROVIDER_ID },
      });
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: "application/json",
    };
    if (this.#organization !== undefined) headers["OpenAI-Organization"] = this.#organization;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response: OpenAIHttpResponse;
    try {
      response = await this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      this.#logger?.error("OpenAI request failed to send", { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("AI_REQUEST_FAILED", "OpenAI request failed to send", { cause: error, details: { provider: PROVIDER_ID, method, path } });
    }
    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      throw new NexusError("AI_REQUEST_FAILED", "OpenAI response could not be read", { cause: error, details: { provider: PROVIDER_ID, path } });
    }
    if (!response.ok) {
      const snippet = text.slice(0, 300);
      if (response.status === 401 || response.status === 403) {
        throw new NexusError("AI_AUTHENTICATION_FAILED", `OpenAI rejected the credentials (status ${response.status})`, {
          details: { provider: PROVIDER_ID, status: response.status, message: snippet },
        });
      }
      if (response.status === 429) {
        throw new NexusError("AI_RATE_LIMITED", "OpenAI rate limit reached", {
          details: { provider: PROVIDER_ID, status: response.status, message: snippet },
        });
      }
      throw new NexusError("AI_REQUEST_FAILED", `OpenAI request failed with status ${response.status}`, {
        details: { provider: PROVIDER_ID, status: response.status, method, path, message: snippet },
      });
    }
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new NexusError("AI_RESPONSE_INVALID", "OpenAI returned invalid JSON", {
        cause: error,
        details: { provider: PROVIDER_ID, path },
      });
    }
  }
}

export function createChatGPTProvider(options: ChatGPTProviderOptions = {}): ChatGPTProvider {
  return new ChatGPTProvider(options);
}
