import { Logger, NexusError } from "../../core/engine/index.ts";
import type { AIManagerImpl } from "./manager.ts";
import type { AIChatRequest, AIChatResponse } from "./types.ts";

/** Provider and model pair. */
export interface ModelReference {
  readonly provider: string;
  readonly model: string;
}

/** Preferred model for one kind of task. */
export interface ModelPreference extends ModelReference {
  readonly taskType: string;
}

export interface ModelSelectorOptions {
  readonly manager: AIManagerImpl;
  readonly preferences?: readonly ModelPreference[];
  readonly logger?: Logger;
}

export interface SelectModelRequest {
  /** Kind of task, for example "planning" or "chat". */
  readonly taskType?: string;
  readonly providerId?: string;
  readonly model?: string;
}

export interface ModelSelection extends ModelReference {
  readonly reason: "requested" | "preference" | "provider-default" | "model" | "default";
}

function validatePreference(value: unknown, index: number): ModelPreference {
  if (typeof value !== "object" || value === null) {
    throw new NexusError("AI_INVALID_OPTION", `Preference ${index} must be an object`, { details: { field: "preferences", index } });
  }
  const item = value as Record<string, unknown>;
  for (const field of ["taskType", "provider", "model"] as const) {
    if (typeof item[field] !== "string" || (item[field] as string).trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", `Preference ${index} ${field} must be a non-empty string`, { details: { field: "preferences", index } });
    }
  }
  return { taskType: item.taskType as string, provider: item.provider as string, model: item.model as string };
}

/** Selects an available provider and model for a request. */
export class ModelSelectorImpl {
  readonly #manager: AIManagerImpl;
  readonly #preferences: readonly ModelPreference[];
  readonly #logger: Logger;

  constructor(options: ModelSelectorOptions) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "ModelSelector options must be an object");
    }
    if (typeof options.manager !== "object" || options.manager === null || typeof options.manager.chat !== "function" || typeof options.manager.listModels !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "manager must be an AI manager", { details: { field: "manager" } });
    }
    if (options.preferences !== undefined && !Array.isArray(options.preferences)) {
      throw new NexusError("AI_INVALID_OPTION", "preferences must be an array", { details: { field: "preferences" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("AI_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    this.#manager = options.manager;
    this.#preferences = Object.freeze((options.preferences ?? []).map((item, index) => validatePreference(item, index)));
    this.#logger = options.logger === undefined ? new Logger({ scope: "ai:models" }) : options.logger.child("ai:models");
  }

  /** Lists models of all connected providers. */
  async listAvailable(): Promise<ModelReference[]> {
    const available: ModelReference[] = [];
    for (const info of this.#manager.list()) {
      if (!info.connected) continue;
      const models = await this.#manager.listModels(info.id);
      for (const model of models.models) available.push({ provider: info.id, model });
    }
    return available;
  }

  async select(request: SelectModelRequest = {}): Promise<ModelSelection> {
    if (typeof request !== "object" || request === null) {
      throw new NexusError("AI_INVALID_OPTION", "Select request must be an object");
    }
    for (const field of ["taskType", "providerId", "model"] as const) {
      const value = request[field];
      if (value !== undefined && (typeof value !== "string" || value.trim().length === 0)) {
        throw new NexusError("AI_INVALID_OPTION", `${field} must be a non-empty string`, { details: { field } });
      }
    }
    if (request.providerId !== undefined) {
      const info = this.#manager.get(request.providerId);
      if (!info.connected) {
        throw new NexusError("AI_NOT_CONFIGURED", `AI provider is not connected: ${info.id}`, { details: { id: info.id } });
      }
    }
    const available = await this.listAvailable();
    if (available.length === 0 && request.providerId === undefined) {
      throw new NexusError("AI_NOT_CONFIGURED", "No AI provider with models is connected");
    }
    const choice = this.#choose(request, available);
    this.#logger.info("Model selected", { provider: choice.provider, model: choice.model, reason: choice.reason });
    return choice;
  }

  /** Selects a model and sends the chat request with that model. */
  async chat(request: Omit<AIChatRequest, "model">, selection: SelectModelRequest = {}): Promise<AIChatResponse> {
    const picked = await this.select(selection);
    return this.#manager.chat({ ...request, model: picked.model }, picked.provider);
  }

  #choose(request: SelectModelRequest, available: readonly ModelReference[]): ModelSelection {
    const { providerId, model, taskType } = request;
    if (providerId !== undefined && model !== undefined) {
      const found = available.find((item) => item.provider === providerId && item.model === model);
      if (found === undefined) {
        throw new NexusError("AI_MODEL_NOT_FOUND", `Model not available: ${providerId}/${model}`, { details: { provider: providerId, model } });
      }
      return { ...found, reason: "requested" };
    }
    if (providerId !== undefined) {
      const forProvider = available.filter((item) => item.provider === providerId);
      if (forProvider.length === 0) {
        throw new NexusError("AI_MODEL_NOT_FOUND", `Provider has no models: ${providerId}`, { details: { provider: providerId } });
      }
      const info = this.#manager.get(providerId);
      const preferred = forProvider.find((item) => item.model === info.defaultModel);
      return { ...(preferred ?? forProvider[0] as ModelReference), reason: "provider-default" };
    }
    if (model !== undefined) {
      const found = available.find((item) => item.model === model);
      if (found === undefined) {
        throw new NexusError("AI_MODEL_NOT_FOUND", `Model not available: ${model}`, { details: { model } });
      }
      return { ...found, reason: "model" };
    }
    if (taskType !== undefined) {
      for (const preference of this.#preferences) {
        if (preference.taskType !== taskType) continue;
        const found = available.find((item) => item.provider === preference.provider && item.model === preference.model);
        if (found !== undefined) return { ...found, reason: "preference" };
      }
    }
    return { ...(available[0] as ModelReference), reason: "default" };
  }
}

export function createModelSelector(options: ModelSelectorOptions): ModelSelectorImpl {
  return new ModelSelectorImpl(options);
}
