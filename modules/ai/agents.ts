import { Logger, NexusError } from "../../core/engine/index.ts";
import type { AIManagerImpl } from "./manager.ts";
import type { TaskPlannerImpl } from "./task-planning.ts";
import type { PlannedTask, TaskPlan } from "./task-planning.ts";

export interface AgentStepResult {
  readonly stepId: string;
  readonly agentId: string;
  readonly ok: boolean;
  readonly output: string;
  readonly attempts: number;
  readonly error?: string;
}

export interface AgentProgressEvent {
  readonly type: "run-started" | "plan-created" | "step-started" | "step-completed" | "step-failed" | "run-completed" | "run-stopped" | "run-failed";
  readonly goal: string;
  readonly stepId?: string;
  readonly agentId?: string;
  readonly message: string;
  readonly timestamp: string;
  readonly steps?: readonly PlannedTask[];
  readonly result?: AgentStepResult;
  readonly results?: readonly AgentStepResult[];
  readonly ok?: boolean;
}

export interface AgentRunResult {
  readonly goal: string;
  readonly plan: TaskPlan;
  readonly steps: readonly AgentStepResult[];
  readonly ok: boolean;
  readonly stopped: boolean;
  readonly provider: string;
  readonly model: string;
}

export interface AgentContext {
  readonly goal: string;
  readonly step: PlannedTask;
  readonly previous: readonly AgentStepResult[];
  readonly providerId?: string;
  readonly model?: string;
  readonly signal?: AbortSignal;
}

export interface AIAgent {
  readonly id: string;
  readonly name: string;
  readonly role: "planner" | "executor" | "reviewer" | "specialist";
  handle(context: AgentContext): Promise<{ ok: boolean; output: string }>;
}

export interface AIAgentManagerOptions {
  readonly manager: AIManagerImpl;
  readonly planner: TaskPlannerImpl;
  readonly logger?: Logger;
  readonly agents?: readonly AIAgent[];
  readonly maxRetries?: number;
}

export interface AgentRunOptions {
  readonly goal: string;
  readonly context?: string;
  readonly providerId?: string;
  readonly model?: string;
  readonly onProgress?: (event: AgentProgressEvent) => void;
  readonly signal?: AbortSignal;
}

const DEFAULT_MAX_RETRIES = 2;

function now(): string {
  return new Date().toISOString();
}

function emit(onProgress: AgentRunOptions["onProgress"], event: Omit<AgentProgressEvent, "timestamp">): void {
  if (typeof onProgress !== "function") return;
  onProgress({ ...event, timestamp: now() });
}

function createDefaultExecutor(manager: AIManagerImpl): AIAgent {
  return {
    id: "executor",
    name: "Executor Agent",
    role: "executor",
    async handle(context) {
      const previousText = context.previous.map((item) => `${item.stepId}: ${item.output}`).join("\n");
      const content = [
        `Goal: ${context.goal}`,
        `Step: ${context.step.title}`,
        `Description: ${context.step.description}`,
        previousText.length > 0 ? `Previous results:\n${previousText}` : "",
      ].filter(Boolean).join("\n\n");
      const response = await manager.chat(
        {
          messages: [{ role: "user", content }],
          system: "You execute one step of a desktop automation plan. Return a concise result or the action taken.",
          temperature: 0.2,
          model: context.model,
          signal: context.signal,
        },
        context.providerId,
      );
      return { ok: true, output: response.content };
    },
  };
}

function createDefaultReviewer(manager: AIManagerImpl): AIAgent {
  return {
    id: "reviewer",
    name: "Reviewer Agent",
    role: "reviewer",
    async handle(context) {
      const response = await manager.chat(
        {
          messages: [{ role: "user", content: `Review this step result.\nStep: ${context.step.title}\nResult: ${context.previous[context.previous.length - 1]?.output ?? ""}\nReply with OK or a short correction.` }],
          system: "You review automation results. Reply with OK if acceptable, otherwise a short correction.",
          temperature: 0,
          model: context.model,
          signal: context.signal,
        },
        context.providerId,
      );
      const text = response.content.trim();
      const ok = /^ok\b/i.test(text);
      return { ok, output: text };
    },
  };
}

export class AIAgentManagerImpl {
  readonly #manager: AIManagerImpl;
  readonly #planner: TaskPlannerImpl;
  readonly #logger: Logger;
  readonly #agents = new Map<string, AIAgent>();
  readonly #maxRetries: number;
  #stopped = false;

  constructor(options: AIAgentManagerOptions) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "AIAgentManager options must be an object");
    }
    if (typeof options.manager !== "object" || options.manager === null || typeof options.manager.chat !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "manager must be an AI manager", { details: { field: "manager" } });
    }
    if (typeof options.planner !== "object" || options.planner === null || typeof options.planner.plan !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "planner must be a task planner", { details: { field: "planner" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("AI_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.maxRetries !== undefined && (typeof options.maxRetries !== "number" || options.maxRetries < 0)) {
      throw new NexusError("AI_INVALID_OPTION", "maxRetries must be a non-negative number", { details: { field: "maxRetries" } });
    }
    this.#manager = options.manager;
    this.#planner = options.planner;
    this.#logger = options.logger === undefined ? new Logger({ scope: "ai:agents" }) : options.logger.child("ai:agents");
    this.#maxRetries = options.maxRetries === undefined ? DEFAULT_MAX_RETRIES : Math.floor(options.maxRetries);
    for (const agent of options.agents ?? []) this.register(agent);
    if (!this.#agents.has("executor")) this.register(createDefaultExecutor(this.#manager));
    if (!this.#agents.has("reviewer")) this.register(createDefaultReviewer(this.#manager));
  }

  register(agent: AIAgent): void {
    if (typeof agent !== "object" || agent === null) {
      throw new NexusError("AI_INVALID_OPTION", "Agent must be an object");
    }
    if (typeof agent.id !== "string" || agent.id.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "Agent id must be a non-empty string", { details: { field: "id" } });
    }
    if (typeof agent.handle !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "Agent handle must be a function", { details: { field: "handle" } });
    }
    if (this.#agents.has(agent.id)) {
      throw new NexusError("AI_INVALID_OPTION", `AI agent already registered: ${agent.id}`, { details: { id: agent.id } });
    }
    this.#agents.set(agent.id, agent);
    this.#logger.info(`AI agent registered: ${agent.id}`);
  }

  unregister(id: string): boolean {
    if (!this.#agents.has(id)) return false;
    this.#agents.delete(id);
    this.#logger.info(`AI agent unregistered: ${id}`);
    return true;
  }

  list(): AIAgent[] {
    return [...this.#agents.values()];
  }

  stop(): void {
    this.#stopped = true;
  }

  async run(options: AgentRunOptions): Promise<AgentRunResult> {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("AI_INVALID_OPTION", "Agent run options must be an object");
    }
    if (typeof options.goal !== "string" || options.goal.trim().length === 0) {
      throw new NexusError("AI_INVALID_OPTION", "Goal must be a non-empty string", { details: { field: "goal" } });
    }
    if (options.onProgress !== undefined && typeof options.onProgress !== "function") {
      throw new NexusError("AI_INVALID_OPTION", "onProgress must be a function", { details: { field: "onProgress" } });
    }
    this.#stopped = false;
    const goal = options.goal.trim();
    const onProgress = options.onProgress;
    emit(onProgress, { type: "run-started", goal, message: "Starting agent run" });

    let planResult;
    try {
      planResult = await this.#planner.plan(goal, { context: options.context, providerId: options.providerId, signal: options.signal });
    } catch (error) {
      emit(onProgress, { type: "run-failed", goal, message: `Planning failed: ${String(error)}` });
      throw error;
    }
    emit(onProgress, { type: "plan-created", goal, message: `Plan created with ${planResult.ordered.length} steps`, steps: [...planResult.ordered] });

    const stepResults: AgentStepResult[] = [];
    const previous = stepResults;
    let stopped = false;
    let runOk = true;

    for (const step of planResult.ordered) {
      if (this.#stopped || options.signal?.aborted) {
        stopped = true;
        break;
      }
      const agent = this.#selectAgent(step);
      emit(onProgress, { type: "step-started", goal, stepId: step.id, agentId: agent.id, message: `Running ${step.title}` });

      let attempts = 0;
      let stepOk = false;
      let output = "";
      let error: string | undefined;
      while (attempts <= this.#maxRetries && !stepOk) {
        if (this.#stopped || options.signal?.aborted) {
          stopped = true;
          break;
        }
        attempts += 1;
        try {
          const result = await agent.handle({ goal, step, previous: [...stepResults], providerId: options.providerId, model: options.model, signal: options.signal });
          output = result.output;
          stepOk = result.ok;
          if (stepOk) {
            const reviewer = this.#agents.get("reviewer");
            if (reviewer !== undefined && agent.id !== "reviewer") {
              const review = await reviewer.handle({ goal, step, previous: [...stepResults, { stepId: step.id, agentId: agent.id, ok: true, output, attempts }], providerId: options.providerId, model: options.model, signal: options.signal });
              if (!review.ok) {
                stepOk = false;
                output = `${output}\nReviewer: ${review.output}`;
              }
            }
          }
        } catch (caught) {
          error = String(caught);
          stepOk = false;
        }
        if (!stepOk && attempts <= this.#maxRetries) {
          emit(onProgress, { type: "step-failed", goal, stepId: step.id, agentId: agent.id, message: `Attempt ${attempts} failed; retrying` });
        }
      }
      if (stopped) break;

      const result: AgentStepResult = {
        stepId: step.id,
        agentId: agent.id,
        ok: stepOk,
        output,
        attempts,
        ...(error !== undefined ? { error } : {}),
      };
      stepResults.push(result);
      if (stepOk) {
        emit(onProgress, { type: "step-completed", goal, stepId: step.id, agentId: agent.id, message: output || "Completed", result });
      } else {
        runOk = false;
        emit(onProgress, { type: "step-failed", goal, stepId: step.id, agentId: agent.id, message: error || output || "Failed", result });
      }
    }

    if (stopped) {
      emit(onProgress, { type: "run-stopped", goal, message: "Agent run stopped", results: [...stepResults] });
    } else {
      emit(onProgress, { type: "run-completed", goal, message: runOk ? "Agent run completed" : "Agent run completed with failures", results: [...stepResults], ok: runOk && !stopped });
    }

    return {
      goal,
      plan: planResult.plan,
      steps: stepResults,
      ok: runOk && !stopped,
      stopped,
      provider: planResult.provider,
      model: planResult.model,
    };
  }

  #selectAgent(step: PlannedTask): AIAgent {
    for (const agent of this.#agents.values()) {
      if (agent.role === "specialist" && (agent as { matches?: (step: PlannedTask) => boolean }).matches?.(step)) {
        return agent;
      }
    }
    const executor = this.#agents.get("executor");
    if (executor === undefined) throw new NexusError("AI_NOT_CONFIGURED", "Executor agent is not registered");
    return executor;
  }
}

export function createAIAgentManager(options: AIAgentManagerOptions): AIAgentManagerImpl {
  return new AIAgentManagerImpl(options);
}