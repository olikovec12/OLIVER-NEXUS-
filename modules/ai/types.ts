import { NexusError } from "../../core/engine/index.ts";

/** Role of a chat message. */
export type AIChatRole = "system" | "user" | "assistant";

/** One message sent to an AI model. */
export interface AIChatMessage {
  readonly role: AIChatRole;
  readonly content: string;
}

/** Provider-independent chat request. */
export interface AIChatRequest {
  readonly messages: readonly AIChatMessage[];
  /** Model id. When omitted, the provider uses its default model. */
  readonly model?: string;
  readonly temperature?: number;
  readonly maxTokens?: number;
  /** Optional system prompt placed before the messages. */
  readonly system?: string;
}

/** Token usage reported by a provider, when available. */
export interface AIUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

/** Provider-independent chat response. */
export interface AIChatResponse {
  readonly provider: string;
  readonly model: string;
  readonly content: string;
  readonly finishReason: string | null;
  readonly usage: AIUsage | null;
}

/** Contract every AI provider integration implements. */
export interface AIProvider {
  readonly id: string;
  readonly defaultModel: string;
  /** Checks that credentials work by listing models. */
  connect(): Promise<void>;
  disconnect(): void;
  isConnected(): boolean;
  listModels(): Promise<string[]>;
  chat(request: AIChatRequest): Promise<AIChatResponse>;
}

/** Validates chat messages and returns a clean copy. Throws AI_INVALID_OPTION on bad input. */
export function normalizeMessages(request: unknown): { messages: AIChatMessage[]; system?: string } {
  if (typeof request !== "object" || request === null) {
    throw new NexusError("AI_INVALID_OPTION", "Chat request must be an object");
  }
  const value = request as Record<string, unknown>;
  if (!Array.isArray(value.messages)) {
    throw new NexusError("AI_INVALID_OPTION", "messages must be an array", { details: { field: "messages" } });
  }
  const messages: AIChatMessage[] = value.messages.map((item, index) => {
    if (typeof item !== "object" || item === null) {
      throw new NexusError("AI_INVALID_OPTION", `Message ${index} must be an object`, { details: { field: "messages", index } });
    }
    const message = item as Record<string, unknown>;
    if (message.role !== "system" && message.role !== "user" && message.role !== "assistant") {
      throw new NexusError("AI_INVALID_OPTION", `Message ${index} has an invalid role`, { details: { field: "messages", index } });
    }
    if (typeof message.content !== "string") {
      throw new NexusError("AI_INVALID_OPTION", `Message ${index} must have string content`, { details: { field: "messages", index } });
    }
    return { role: message.role, content: message.content };
  });
  if (messages.length === 0) {
    throw new NexusError("AI_INVALID_OPTION", "At least one message is required", { details: { field: "messages" } });
  }
  if (value.system !== undefined && typeof value.system !== "string") {
    throw new NexusError("AI_INVALID_OPTION", "system must be a string", { details: { field: "system" } });
  }
  return {
    messages,
    ...(typeof value.system === "string" && value.system.length > 0 ? { system: value.system } : {}),
  };
}
