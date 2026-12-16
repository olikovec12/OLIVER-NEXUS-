import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import {
  normalizeMessages,
  type AIChatRequest,
  type AIChatResponse,
  type AIProvider,
  type AIUsage,
} from "../types.ts";

/** Minimal response shape used from fetch, so tests can inject a fake. */
export interface AnthropicHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export type AnthropicFetch = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<AnthropicHttpResponse>;

export interface ClaudeProviderOptions {
  /** API key. Never hard-code it; use the ANTHROPIC_API_KEY environment variable. */
  readonly apiKey?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Default model, for example claude-sonnet-4-5. */
  readonly model?: string;
  readonly baseUrl?: string;
  /** Version header value sent as anthropic-version. */
  readonly apiVersion?: string;
  readonly fetchImpl?: AnthropicFetch;
  readonly timeoutMs?: number;
  readonly logger?: Logger;
}

const PROVIDER_ID = "claude";
const DEFAULT_API_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 1024;
export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-4-5";

/** Integration for the real Anthropic Messages API. */
export class ClaudeProvider implements AIProvider {
  readonly id = PROVIDER_ID;
  readonly defaultModel: string;
  readonly #apiKey: string | undefined;
  readonly #baseUrl: string;
  readonly #apiVersion: string;
  readonly #fetch: AnthropicFetch;
  readonly #timeoutMs: number;
  readonly #logger: Logger | undefined;
  #connected = false;

  constructor(options: ClaudeProviderOptions = {}) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "Claude provider options must be an object");
    }
    const env = options.env ?? process.env;
    const rawKey = options.apiKey ?? env.ANTHROPIC_API_KEY;
    if (rawKey !== undefined && typeof rawKey !== "string") {
      throw new NexusError("AI_INVALID_OPTION", "apiKey must be a string", { details: { field: "apiKey" } });
    }
    this.#apiKey = typeof rawKey === "string" && rawKey.trim().length > 0 ? rawKey.trim() : undefined;
    const base = options.baseUrl ?? "https://api.anthropic.com";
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
    const model = options.model ?? env.ANTHROPIC_MODEL ?? DEFAULT_CLAUDE_MODEL;
    if (typeof model !== "string" || model.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "model must be a non-empty string", { details: { field: "model" } });
    }
    this.defaultModel = model.trim();
    const apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;
    if (typeof apiVersion !== "string" || apiVersion.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "apiVersion must be a non-empty string", { details: { field: "apiVersion" } });
    }
    this.#apiVersion = apiVersion.trim();
    const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as AnthropicFetch);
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
    this.#requireKey();
    await this.listModels();
    this.#connected = true;
  }

  disconnect(): void {
    this.#connected = false;
  }

  async listModels(): Promise<string[]> {
    const data = await this.#request<{ data?: Array<{ id?: unknown }> }>("GET", "/v1/models");
    if (!Array.isArray(data?.data)) {
      throw new NexusError("AI_RESPONSE_INVALID", "Anthropic returned an invalid model list", { details: { provider: PROVIDER_ID } });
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
      max_tokens: DEFAULT_MAX_TOKENS,
      messages: messages
        .filter((message) => message.role !== "system")
        .map((message) => ({ role: message.role, content: message.content })),
    };
    const systemParts = [
      ...(system === undefined ? [] : [system]),
      ...messages.filter((message) => message.role === "system").map((message) => message.content),
    ];
    if (systemParts.length > 0) body.system = systemParts.join("\n\n");
    if (body.messages === undefined || !Array.isArray(body.messages) || body.messages.length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "At least one user or assistant message is required", { details: { field: "messages" } });
    }
    if (value.temperature !== undefined) {
      if (typeof value.temperature !== "number" || !Number.isFinite(value.temperature) || value.temperature < 0 || value.temperature > 1) {
        throw new NexusError("AI_INVALID_OPTION", "temperature must be a number between 0 and 1", { details: { field: "temperature" } });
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
      content?: Array<{ type?: unknown; text?: unknown }>;
      stop_reason?: unknown;
      usage?: { input_tokens?: unknown; output_tokens?: unknown };
    }>("POST", "/v1/messages", body);
    if (!Array.isArray(data?.content)) {
      throw new NexusError("AI_RESPONSE_INVALID", "Anthropic returned no content blocks", { details: { provider: PROVIDER_ID, model } });
    }
    const content = data.content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text as string)
      .join("");
    if (content.length === 0) {
      throw new NexusError("AI_RESPONSE_INVALID", "Anthropic returned no text content", { details: { provider: PROVIDER_ID, model } });
    }
    let usage: AIUsage | null = null;
    if (data.usage !== undefined && data.usage !== null) {
      const promptTokens = Number(data.usage.input_tokens ?? 0);
      const completionTokens = Number(data.usage.output_tokens ?? 0);
      const safePrompt = Number.isFinite(promptTokens) ? promptTokens : 0;
      const safeCompletion = Number.isFinite(completionTokens) ? completionTokens : 0;
      usage = {
        promptTokens: safePrompt,
        completionTokens: safeCompletion,
        totalTokens: safePrompt + safeCompletion,
      };
    }
    return {
      provider: PROVIDER_ID,
      model: typeof data.model === "string" && data.model.length > 0 ? data.model : model,
      content,
      finishReason: typeof data.stop_reason === "string" ? data.stop_reason : null,
      usage,
    };
  }

  #requireKey(): string {
    if (this.#apiKey === undefined) {
      throw new NexusError("AI_NOT_CONFIGURED", "Anthropic API key is missing; set ANTHROPIC_API_KEY or the apiKey option", {
        details: { provider: PROVIDER_ID },
      });
    }
    return this.#apiKey;
  }

  async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const apiKey = this.#requireKey();
    const headers: Record<string, string> = {
      "x-api-key": apiKey,
      "anthropic-version": this.#apiVersion,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response: AnthropicHttpResponse;
    try {
      response = await this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      this.#logger?.error("Anthropic request failed to send", { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("AI_REQUEST_FAILED", "Anthropic request failed to send", { cause: error, details: { provider: PROVIDER_ID, method, path } });
    }
    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      throw new NexusError("AI_REQUEST_FAILED", "Anthropic response could not be read", { cause: error, details: { provider: PROVIDER_ID, path } });
    }
    if (!response.ok) {
      const snippet = text.slice(0, 300);
      if (response.status === 401 || response.status === 403) {
        throw new NexusError("AI_AUTHENTICATION_FAILED", `Anthropic rejected the credentials (status ${response.status})`, {
          details: { provider: PROVIDER_ID, status: response.status, message: snippet },
        });
      }
      if (response.status === 429) {
        throw new NexusError("AI_RATE_LIMITED", "Anthropic rate limit reached", {
          details: { provider: PROVIDER_ID, status: response.status, message: snippet },
        });
      }
      throw new NexusError("AI_REQUEST_FAILED", `Anthropic request failed with status ${response.status}`, {
        details: { provider: PROVIDER_ID, status: response.status, method, path, message: snippet },
      });
    }
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new NexusError("AI_RESPONSE_INVALID", "Anthropic returned invalid JSON", {
        cause: error,
        details: { provider: PROVIDER_ID, path },
      });
    }
  }
}

export function createClaudeProvider(options: ClaudeProviderOptions = {}): ClaudeProvider {
  return new ClaudeProvider(options);
}
