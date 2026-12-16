import { Logger, NexusError } from "../../core/engine/index.ts";
import type { AIManagerImpl } from "./manager.ts";

/** One concrete action extracted from a natural-language request. */
export interface NaturalLanguageAction {
  readonly type: string;
  readonly target: string | null;
  readonly details: string;
}

/** Structured meaning of a natural-language request. */
export interface NaturalLanguageIntent {
  readonly goal: string;
  readonly actions: readonly NaturalLanguageAction[];
  readonly constraints: readonly string[];
  readonly requiresConfirmation: boolean;
}

export interface NaturalLanguageInterpretResult {
  readonly intent: NaturalLanguageIntent;
  readonly provider: string;
  readonly model: string;
  readonly raw: string;
}

export interface NaturalLanguageInterpretOptions {
  readonly providerId?: string;
  readonly context?: string;
}

export interface NaturalLanguageProcessorOptions {
  readonly manager: AIManagerImpl;
  readonly logger?: Logger;
}

const SYSTEM_PROMPT = [
  "You turn a user request into a structured JSON intent for OLIVER NEXUS.",
  'Return only JSON: {"goal":string,"actions":[{"type":string,"target":string|null,"details":string}],"constraints":[string],"requiresConfirmation":boolean}.',
  "Set requiresConfirmation to true when the request deletes, overwrites or otherwise changes data.",
  "Do not call tools. Do not add text outside the JSON.",
].join("\n");

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const firstLineEnd = trimmed.indexOf("\n");
  if (firstLineEnd === -1) return trimmed;
  const body = trimmed.slice(firstLineEnd + 1);
  return body.endsWith("```") ? body.slice(0, -3).trim() : body.trim();
}

/** Parses and validates the JSON intent returned by an AI model. */
export function parseNaturalLanguageIntent(raw: string): NaturalLanguageIntent {
  if (typeof raw !== "string") {
    throw new NexusError("AI_RESPONSE_INVALID", "AI response must be a string");
  }
  const text = stripCodeFences(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new NexusError("AI_RESPONSE_INVALID", "AI response is not valid JSON", { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new NexusError("AI_RESPONSE_INVALID", "AI response must be a JSON object");
  }
  const value = parsed as Record<string, unknown>;
  if (typeof value.goal !== "string" || value.goal.trim().length === 0) {
    throw new NexusError("AI_RESPONSE_INVALID", "Intent goal must be a non-empty string", { details: { field: "goal" } });
  }
  if (!Array.isArray(value.actions)) {
    throw new NexusError("AI_RESPONSE_INVALID", "Intent actions must be an array", { details: { field: "actions" } });
  }
  const actions: NaturalLanguageAction[] = value.actions.map((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new NexusError("AI_RESPONSE_INVALID", `Action ${index} must be an object`, { details: { field: "actions", index } });
    }
    const action = item as Record<string, unknown>;
    if (typeof action.type !== "string" || action.type.trim().length === 0) {
      throw new NexusError("AI_RESPONSE_INVALID", `Action ${index} must have a type`, { details: { field: "actions", index } });
    }
    if (action.target !== undefined && action.target !== null && typeof action.target !== "string") {
      throw new NexusError("AI_RESPONSE_INVALID", `Action ${index} target must be a string or null`, { details: { field: "actions", index } });
    }
    if (action.details !== undefined && typeof action.details !== "string") {
      throw new NexusError("AI_RESPONSE_INVALID", `Action ${index} details must be a string`, { details: { field: "actions", index } });
    }
    return {
      type: action.type.trim(),
      target: typeof action.target === "string" && action.target.trim().length > 0 ? action.target : null,
      details: typeof action.details === "string" ? action.details : "",
    };
  });
  const constraintsValue = value.constraints ?? [];
  if (!Array.isArray(constraintsValue) || constraintsValue.some((item) => typeof item !== "string")) {
    throw new NexusError("AI_RESPONSE_INVALID", "Intent constraints must be an array of strings", { details: { field: "constraints" } });
  }
  const confirmValue = value.requiresConfirmation ?? false;
  if (typeof confirmValue !== "boolean") {
    throw new NexusError("AI_RESPONSE_INVALID", "Intent requiresConfirmation must be a boolean", { details: { field: "requiresConfirmation" } });
  }
  return {
    goal: value.goal.trim(),
    actions,
    constraints: [...(constraintsValue as string[])],
    requiresConfirmation: confirmValue,
  };
}

/** Converts natural-language requests into structured intents through the AI manager. */
export class NaturalLanguageProcessorImpl {
  readonly #manager: AIManagerImpl;
  readonly #logger: Logger;

  constructor(options: NaturalLanguageProcessorOptions) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "NaturalLanguageProcessor options must be an object");
    }
    if (typeof options.manager !== "object" || options.manager === null || typeof options.manager.chat !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "manager must be an AI manager", { details: { field: "manager" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("AI_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    this.#manager = options.manager;
    this.#logger = options.logger === undefined ? new Logger({ scope: "ai:nl" }) : options.logger.child("ai:nl");
  }

  async interpret(text: string, options: NaturalLanguageInterpretOptions = {}): Promise<NaturalLanguageInterpretResult> {
    if (typeof text !== "string" || text.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "Request text must be a non-empty string", { details: { field: "text" } });
    }
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "Interpret options must be an object");
    }
    if (options.providerId !== undefined && (typeof options.providerId !== "string" || options.providerId.length === 0)) {
      throw new NexusError("AI_INVALID_OPTION", "providerId must be a non-empty string", { details: { field: "providerId" } });
    }
    if (options.context !== undefined && typeof options.context !== "string") {
      throw new NexusError("AI_INVALID_OPTION", "context must be a string", { details: { field: "context" } });
    }
    const content = typeof options.context === "string" && options.context.length > 0 ? `${text}\n\nContext:\n${options.context}` : text;
    const response = await this.#manager.chat(
      { messages: [{ role: "user", content }], system: SYSTEM_PROMPT, temperature: 0 },
      options.providerId,
    );
    const intent = parseNaturalLanguageIntent(response.content);
    this.#logger.info("Natural-language request interpreted", { provider: response.provider, actions: intent.actions.length });
    return { intent, provider: response.provider, model: response.model, raw: response.content };
  }
}

export function createNaturalLanguageProcessor(options: NaturalLanguageProcessorOptions): NaturalLanguageProcessorImpl {
  return new NaturalLanguageProcessorImpl(options);
}
