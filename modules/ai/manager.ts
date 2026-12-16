import { Logger, NexusError } from "../../core/engine/index.ts";
import type { AIChatRequest, AIChatResponse, AIProvider } from "./types.ts";

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

export interface AIManagerOptions {
  readonly logger?: Logger;
  /** Providers registered on construction. */
  readonly providers?: readonly AIProvider[];
}

export interface AIProviderInfo {
  readonly id: string;
  readonly defaultModel: string;
  readonly connected: boolean;
}

/** Validates a provider object before registration. */
export function validateProvider(provider: unknown): AIProvider {
  if (typeof provider !== "object" || provider === null) {
    throw new NexusError("AI_INVALID_PROVIDER", "Provider must be an object");
  }
  const value = provider as Record<string, unknown>;
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) {
    throw new NexusError("AI_INVALID_PROVIDER", "Provider id must match /^[a-z][a-z0-9-]*$/", { details: { field: "id" } });
  }
  if (typeof value.defaultModel !== "string" || value.defaultModel.trim().length === 0) {
    throw new NexusError("AI_INVALID_PROVIDER", "Provider defaultModel must be a non-empty string", { details: { field: "defaultModel" } });
  }
  for (const method of ["connect", "disconnect", "isConnected", "listModels", "chat"] as const) {
    if (typeof value[method] !== "function") {
      throw new NexusError("AI_INVALID_PROVIDER", `Provider ${method} must be a function`, { details: { field: method } });
    }
  }
  return provider as AIProvider;
}

/** Registry and lifecycle manager for AI providers. */
export class AIManagerImpl {
  readonly #providers = new Map<string, AIProvider>();
  readonly #logger: Logger;

  constructor(options: AIManagerOptions = {}) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "AIManager options must be an object");
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("AI_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.providers !== undefined && !Array.isArray(options.providers)) {
      throw new NexusError("AI_INVALID_OPTION", "providers must be an array", { details: { field: "providers" } });
    }
    this.#logger = options.logger === undefined ? new Logger({ scope: "ai" }) : options.logger.child("ai");
    for (const provider of options.providers ?? []) this.register(provider);
  }

  register(provider: AIProvider): AIProviderInfo {
    const valid = validateProvider(provider);
    if (this.#providers.has(valid.id)) {
      throw new NexusError("AI_PROVIDER_DUPLICATE", `AI provider already registered: ${valid.id}`, { details: { id: valid.id } });
    }
    this.#providers.set(valid.id, valid);
    this.#logger.info(`AI provider registered: ${valid.id}`);
    return this.get(valid.id);
  }

  unregister(id: string): boolean {
    const provider = this.#require(id);
    if (provider.isConnected()) provider.disconnect();
    this.#providers.delete(id);
    this.#logger.info(`AI provider unregistered: ${id}`);
    return true;
  }

  has(id: string): boolean {
    return this.#providers.has(id);
  }

  get(id: string): AIProviderInfo {
    const provider = this.#require(id);
    return Object.freeze({ id: provider.id, defaultModel: provider.defaultModel, connected: provider.isConnected() });
  }

  list(): AIProviderInfo[] {
    return [...this.#providers.keys()].sort().map((id) => this.get(id));
  }

  async connect(id: string): Promise<AIProviderInfo> {
    const provider = this.#require(id);
    try {
      await provider.connect();
    } catch (error) {
      this.#logger.error(`AI provider connection failed: ${id}`, { error });
      throw error;
    }
    this.#logger.info(`AI provider connected: ${id}`);
    return this.get(id);
  }

  disconnect(id: string): AIProviderInfo {
    const provider = this.#require(id);
    if (!provider.isConnected()) {
      throw new NexusError("AI_INVALID_OPTION", `AI provider is not connected: ${id}`, { details: { id } });
    }
    provider.disconnect();
    this.#logger.info(`AI provider disconnected: ${id}`);
    return this.get(id);
  }

  /** Connects every registered provider that is not connected yet. Returns connected ids. */
  async connectAll(): Promise<string[]> {
    const connected: string[] = [];
    for (const id of [...this.#providers.keys()].sort()) {
      const provider = this.#require(id);
      if (provider.isConnected()) continue;
      await this.connect(id);
      connected.push(id);
    }
    return connected;
  }

  disconnectAll(): void {
    for (const id of [...this.#providers.keys()].sort()) {
      const provider = this.#require(id);
      if (provider.isConnected()) provider.disconnect();
    }
  }

  async listModels(id?: string): Promise<{ provider: string; models: string[] }> {
    const provider = id === undefined ? this.#firstConnected() : this.#require(id);
    if (!provider.isConnected()) {
      throw new NexusError("AI_NOT_CONFIGURED", `AI provider is not connected: ${provider.id}`, { details: { id: provider.id } });
    }
    return { provider: provider.id, models: await provider.listModels() };
  }

  /**
   * Sends a chat request. Uses `providerId` when given, otherwise the first
   * connected provider in id order.
   */
  async chat(request: AIChatRequest, providerId?: string): Promise<AIChatResponse> {
    const provider = providerId === undefined ? this.#firstConnected() : this.#require(providerId);
    if (!provider.isConnected()) {
      throw new NexusError("AI_NOT_CONFIGURED", `AI provider is not connected: ${provider.id}`, { details: { id: provider.id } });
    }
    try {
      return await provider.chat(request);
    } catch (error) {
      this.#logger.error(`AI chat failed: ${provider.id}`, { error });
      throw error;
    }
  }

  #firstConnected(): AIProvider {
    for (const id of [...this.#providers.keys()].sort()) {
      const provider = this.#require(id);
      if (provider.isConnected()) return provider;
    }
    throw new NexusError("AI_NOT_CONFIGURED", "No AI provider is connected");
  }

  #require(id: string): AIProvider {
    if (typeof id !== "string" || id.length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "Provider id must be a non-empty string", { details: { field: "id" } });
    }
    const provider = this.#providers.get(id);
    if (provider === undefined) {
      throw new NexusError("AI_PROVIDER_NOT_FOUND", `AI provider not found: ${id}`, { details: { id } });
    }
    return provider;
  }
}

export function createAIManager(options: AIManagerOptions = {}): AIManagerImpl {
  return new AIManagerImpl(options);
}
