import { NexusError } from "../../core/engine/index.ts";

export type AIChatRole = "system" | "user" | "assistant";

export interface AIChatMessage {
  readonly role: AIChatRole;
  readonly content: string;
}

export interface AIChatRequest {
  readonly messages: readonly AIChatMessage[];
  readonly model?: string;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly system?: string;
  readonly signal?: AbortSignal;
}

export interface AIUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface AIChatResponse {
  readonly provider: string;
  readonly model: string;
  readonly content: string;
  readonly finishReason: string | null;
  readonly usage: AIUsage | null;
}

export interface AIProvider {
  readonly id: string;
  readonly defaultModel: string;
  connect(): Promise<void>;
  disconnect(): void;
  isConnected(): boolean;
  listModels(): Promise<string[]>;
  chat(request: AIChatRequest): Promise<AIChatResponse>;
}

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
