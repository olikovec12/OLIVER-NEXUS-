import { Logger, NexusError } from "../../core/engine/index.ts";
import type { AIManagerImpl } from "./manager.ts";

const STEP_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/** One step of a task plan. */
export interface PlannedTask {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly dependsOn: readonly string[];
  readonly connector: string | null;
  readonly operation: string | null;
  readonly destructive: boolean;
}

/** Structured plan for a user goal. */
export interface TaskPlan {
  readonly goal: string;
  readonly steps: readonly PlannedTask[];
  readonly notes: readonly string[];
}

export interface TaskPlanResult {
  readonly plan: TaskPlan;
  /** Steps in dependency order. */
  readonly ordered: readonly PlannedTask[];
  readonly provider: string;
  readonly model: string;
  readonly raw: string;
}

export interface TaskPlanOptions {
  readonly providerId?: string;
  readonly context?: string;
  readonly signal?: AbortSignal;
}

export interface TaskPlannerOptions {
  readonly manager: AIManagerImpl;
  readonly logger?: Logger;
}

const SYSTEM_PROMPT = [
  "You plan desktop automation tasks for OLIVER NEXUS.",
  'Return only JSON: {"goal":string,"steps":[{"id":string,"title":string,"description":string,"dependsOn":[string],"connector":string|null,"operation":string|null,"destructive":boolean}],"notes":[string]}.',
  "Step ids must match /^[a-z][a-z0-9-]*$/ and be unique. dependsOn may only reference other step ids.",
  "Use connector and operation names when a connector should run the step; otherwise set them to null.",
  "Mark steps that delete or overwrite data as destructive. Do not call tools.",
].join("\n");

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const firstLineEnd = trimmed.indexOf("\n");
  if (firstLineEnd === -1) return trimmed;
  const body = trimmed.slice(firstLineEnd + 1);
  return body.endsWith("```") ? body.slice(0, -3).trim() : body.trim();
}

/** Parses and validates the JSON plan returned by an AI model. */
export function parseTaskPlan(raw: string): TaskPlan {
  if (typeof raw !== "string") {
    throw new NexusError("AI_RESPONSE_INVALID", "AI response must be a string");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFences(raw));
  } catch (error) {
    throw new NexusError("AI_RESPONSE_INVALID", "AI response is not valid JSON", { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new NexusError("AI_RESPONSE_INVALID", "AI response must be a JSON object");
  }
  const value = parsed as Record<string, unknown>;
  if (typeof value.goal !== "string" || value.goal.trim().length === 0) {
    throw new NexusError("AI_RESPONSE_INVALID", "Plan goal must be a non-empty string", { details: { field: "goal" } });
  }
  if (!Array.isArray(value.steps) || value.steps.length === 0) {
    throw new NexusError("AI_PLAN_FAILED", "Plan must contain at least one step", { details: { field: "steps" } });
  }
  const steps: PlannedTask[] = value.steps.map((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new NexusError("AI_RESPONSE_INVALID", `Step ${index} must be an object`, { details: { field: "steps", index } });
    }
    const step = item as Record<string, unknown>;
    if (typeof step.id !== "string" || typeof step.title !== "string" || typeof step.description !== "string") {
      throw new NexusError("AI_RESPONSE_INVALID", `Step ${index} must have string id, title and description`, { details: { field: "steps", index } });
    }
    const dependsRaw = step.dependsOn ?? [];
    if (!Array.isArray(dependsRaw) || dependsRaw.some((dep: unknown) => typeof dep !== "string")) {
      throw new NexusError("AI_RESPONSE_INVALID", `Step ${index} dependsOn must be an array of strings`, { details: { field: "steps", index } });
    }
    for (const field of ["connector", "operation"] as const) {
      if (step[field] !== undefined && step[field] !== null && typeof step[field] !== "string") {
        throw new NexusError("AI_RESPONSE_INVALID", `Step ${index} ${field} must be a string or null`, { details: { field: "steps", index } });
      }
    }
    if (step.destructive !== undefined && typeof step.destructive !== "boolean") {
      throw new NexusError("AI_RESPONSE_INVALID", `Step ${index} destructive must be a boolean`, { details: { field: "steps", index } });
    }
    return {
      id: step.id,
      title: step.title,
      description: step.description,
      dependsOn: [...(dependsRaw as string[])],
      connector: typeof step.connector === "string" && step.connector.length > 0 ? step.connector : null,
      operation: typeof step.operation === "string" && step.operation.length > 0 ? step.operation : null,
      destructive: step.destructive === true,
    };
  });
  const notesRaw = value.notes ?? [];
  if (!Array.isArray(notesRaw) || notesRaw.some((note) => typeof note !== "string")) {
    throw new NexusError("AI_RESPONSE_INVALID", "Plan notes must be an array of strings", { details: { field: "notes" } });
  }
  const plan: TaskPlan = {
    goal: value.goal.trim(),
    steps,
    notes: [...(notesRaw as string[])],
  };
  orderTasks(plan);
  return plan;
}

/** Returns the plan steps in dependency order. Stable for steps without dependencies. */
export function orderTasks(plan: TaskPlan): PlannedTask[] {
  if (typeof plan !== "object" || plan === null || !Array.isArray(plan.steps)) {
    throw new NexusError("AI_PLAN_FAILED", "Plan must be an object with a steps array");
  }
  if (plan.steps.length === 0) {
    throw new NexusError("AI_PLAN_FAILED", "Plan must contain at least one step");
  }
  const byId = new Map<string, PlannedTask>();
  for (const step of plan.steps) {
    if (typeof step.id !== "string" || !STEP_ID_PATTERN.test(step.id)) {
      throw new NexusError("AI_PLAN_FAILED", `Invalid step id: ${String(step.id)}`, { details: { id: step.id } });
    }
    if (byId.has(step.id)) {
      throw new NexusError("AI_PLAN_FAILED", `Duplicate step id: ${step.id}`, { details: { id: step.id } });
    }
    byId.set(step.id, step);
  }
  for (const step of plan.steps) {
    for (const dependency of step.dependsOn) {
      if (!byId.has(dependency)) {
        throw new NexusError("AI_PLAN_FAILED", `Step ${step.id} depends on unknown step ${dependency}`, { details: { id: step.id, dependency } });
      }
      if (dependency === step.id) {
        throw new NexusError("AI_PLAN_FAILED", `Step ${step.id} depends on itself`, { details: { id: step.id } });
      }
    }
  }
  const ordered: PlannedTask[] = [];
  const done = new Set<string>();
  let remaining = [...plan.steps];
  while (remaining.length > 0) {
    const ready = remaining.filter((step) => step.dependsOn.every((dep: string) => done.has(dep)));
    if (ready.length === 0) {
      throw new NexusError("AI_PLAN_FAILED", "Plan contains a dependency cycle", { details: { pending: remaining.map((step) => step.id) } });
    }
    for (const step of ready) {
      ordered.push(step);
      done.add(step.id);
    }
    remaining = remaining.filter((step) => !done.has(step.id));
  }
  return ordered;
}

/** Plans tasks from a goal through the AI manager. */
export class TaskPlannerImpl {
  readonly #manager: AIManagerImpl;
  readonly #logger: Logger;

  constructor(options: TaskPlannerOptions) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "TaskPlanner options must be an object");
    }
    if (typeof options.manager !== "object" || options.manager === null || typeof options.manager.chat !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "manager must be an AI manager", { details: { field: "manager" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("AI_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    this.#manager = options.manager;
    this.#logger = options.logger === undefined ? new Logger({ scope: "ai:planner" }) : options.logger.child("ai:planner");
  }

  async plan(goal: string, options: TaskPlanOptions = {}): Promise<TaskPlanResult> {
    if (typeof goal !== "string" || goal.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "Goal must be a non-empty string", { details: { field: "goal" } });
    }
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "Plan options must be an object");
    }
    if (options.providerId !== undefined && (typeof options.providerId !== "string" || options.providerId.length === 0)) {
      throw new NexusError("AI_INVALID_OPTION", "providerId must be a non-empty string", { details: { field: "providerId" } });
    }
    if (options.context !== undefined && typeof options.context !== "string") {
      throw new NexusError("AI_INVALID_OPTION", "context must be a string", { details: { field: "context" } });
    }
    if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) {
      throw new NexusError("AI_INVALID_OPTION", "signal must be an AbortSignal", { details: { field: "signal" } });
    }
    const content = typeof options.context === "string" && options.context.length > 0 ? `${goal}\n\nContext:\n${options.context}` : goal;
    const response = await this.#manager.chat(
      { messages: [{ role: "user", content }], system: SYSTEM_PROMPT, temperature: 0, signal: options.signal },
      options.providerId,
    );
    const plan = parseTaskPlan(response.content);
    const ordered = orderTasks(plan);
    this.#logger.info("Task plan created", { provider: response.provider, steps: plan.steps.length });
    return { plan, ordered, provider: response.provider, model: response.model, raw: response.content };
  }
}

export function createTaskPlanner(options: TaskPlannerOptions): TaskPlannerImpl {
  return new TaskPlannerImpl(options);
}