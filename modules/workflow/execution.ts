import { Logger, NexusError, toError } from "../../core/engine/index.ts";
import type { WorkflowBlockDraft, WorkflowDraft, WorkflowEdge } from "./generator.ts";

export interface WorkflowRunContext {
  readonly workflow: string;
  /** Outputs of completed blocks by block id. */
  readonly outputs: ReadonlyMap<string, unknown>;
}

export type WorkflowTaskRunner = (block: WorkflowBlockDraft, context: WorkflowRunContext) => Promise<unknown> | unknown;
export type WorkflowConfirm = (block: WorkflowBlockDraft) => Promise<boolean> | boolean;

export interface WorkflowExecutorOptions {
  /** Runs one task block. Called only after validation and confirmation. */
  readonly run: WorkflowTaskRunner;
  /** Called before a block marked `destructive` runs. Required for destructive blocks. */
  readonly confirm?: WorkflowConfirm;
  readonly logger?: Logger;
}

export interface WorkflowStepResult {
  readonly blockId: string;
  readonly label: string;
  readonly status: "completed";
  readonly output: unknown;
}

export interface WorkflowExecutionResult {
  readonly workflow: string;
  readonly status: "completed";
  readonly steps: readonly WorkflowStepResult[];
  readonly startedAt: string;
  readonly finishedAt: string;
}

function invalidDraft(message: string, details?: Record<string, unknown>): NexusError {
  return new NexusError("WF_INVALID", message, details === undefined ? {} : { details });
}

function validateBlocks(value: unknown): WorkflowBlockDraft[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidDraft("Workflow must contain at least one block", { field: "blocks" });
  }
  const seen = new Set<string>();
  return value.map((item: unknown, index: number) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw invalidDraft(`Block ${index} must be an object`, { index });
    }
    const block = item as Record<string, unknown>;
    if (typeof block.id !== "string" || block.id.length === 0) {
      throw invalidDraft(`Block ${index} id must be a non-empty string`, { index, field: "id" });
    }
    if (seen.has(block.id)) {
      throw invalidDraft(`Duplicate block id: ${block.id}`, { blockId: block.id });
    }
    seen.add(block.id);
    if (block.type !== "task") {
      throw invalidDraft(`Block ${block.id} type must be task`, { blockId: block.id, field: "type" });
    }
    if (typeof block.label !== "string" || block.label.trim().length === 0) {
      throw invalidDraft(`Block ${block.id} label must be a non-empty string`, { blockId: block.id, field: "label" });
    }
    if (typeof block.config !== "object" || block.config === null || Array.isArray(block.config)) {
      throw invalidDraft(`Block ${block.id} config must be an object`, { blockId: block.id, field: "config" });
    }
    const config = block.config as Record<string, unknown>;
    if (config.destructive !== undefined && typeof config.destructive !== "boolean") {
      throw invalidDraft(`Block ${block.id} destructive must be a boolean`, { blockId: block.id, field: "destructive" });
    }
    return {
      id: block.id,
      type: "task" as const,
      label: block.label.trim(),
      config: {
        taskId: typeof config.taskId === "string" ? config.taskId : block.id,
        connector: typeof config.connector === "string" ? config.connector : null,
        operation: typeof config.operation === "string" ? config.operation : null,
        description: typeof config.description === "string" ? config.description : "",
        destructive: config.destructive === true,
      },
    };
  });
}

function validateEdges(value: unknown, blockIds: ReadonlySet<string>): WorkflowEdge[] {
  if (!Array.isArray(value)) {
    throw invalidDraft("Workflow edges must be an array", { field: "edges" });
  }
  const edges: WorkflowEdge[] = [];
  for (const [index, item] of value.entries()) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw invalidDraft(`Edge ${index} must be an object`, { index });
    }
    const edge = item as Record<string, unknown>;
    if (typeof edge.from !== "string" || typeof edge.to !== "string") {
      throw invalidDraft(`Edge ${index} must have string from and to`, { index });
    }
    if (!blockIds.has(edge.from)) {
      throw invalidDraft(`Edge ${index} references unknown block ${edge.from}`, { index, blockId: edge.from });
    }
    if (!blockIds.has(edge.to)) {
      throw invalidDraft(`Edge ${index} references unknown block ${edge.to}`, { index, blockId: edge.to });
    }
    if (edge.from === edge.to) {
      throw invalidDraft(`Edge ${index} connects block ${edge.from} to itself`, { index, blockId: edge.from });
    }
    edges.push({ from: edge.from, to: edge.to });
  }
  return edges;
}

function orderBlocks(blocks: readonly WorkflowBlockDraft[], edges: readonly WorkflowEdge[]): WorkflowBlockDraft[] {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const remaining = new Set(blocks.map((block) => block.id));
  const ordered: WorkflowBlockDraft[] = [];
  while (remaining.size > 0) {
    const ready = blocks.filter((block) => {
      if (!remaining.has(block.id)) return false;
      return edges.every((edge) => edge.to !== block.id || !remaining.has(edge.from));
    });
    if (ready.length === 0) {
      throw invalidDraft("Workflow contains a cycle", { pending: [...remaining] });
    }
    for (const block of ready) {
      ordered.push(block);
      remaining.delete(block.id);
    }
  }
  return ordered.map((block) => byId.get(block.id) as WorkflowBlockDraft);
}

/** Checks a workflow draft and returns a normalized copy. Throws `WF_INVALID`. */
export function validateWorkflowDraft(draft: WorkflowDraft): WorkflowDraft {
  if (typeof draft !== "object" || draft === null || Array.isArray(draft)) {
    throw invalidDraft("Workflow draft must be an object");
  }
  const value = draft as unknown as Record<string, unknown>;
  if (typeof value.name !== "string" || value.name.trim().length === 0) {
    throw invalidDraft("Workflow name must be a non-empty string", { field: "name" });
  }
  if (typeof value.description !== "string") {
    throw invalidDraft("Workflow description must be a string", { field: "description" });
  }
  if (typeof value.goal !== "string") {
    throw invalidDraft("Workflow goal must be a string", { field: "goal" });
  }
  const blocks = validateBlocks(value.blocks);
  const edges = validateEdges(value.edges, new Set(blocks.map((block) => block.id)));
  orderBlocks(blocks, edges);
  return {
    name: value.name.trim(),
    description: value.description,
    goal: value.goal,
    blocks,
    edges,
  };
}

/** Runs a workflow draft block by block in dependency order. */
export class WorkflowExecutorImpl {
  readonly #run: WorkflowTaskRunner;
  readonly #confirm: WorkflowConfirm | undefined;
  readonly #logger: Logger;

  constructor(options: WorkflowExecutorOptions) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("WF_INVALID_OPTION", "Executor options must be an object");
    }
    if (typeof options.run !== "function") {
      throw new NexusError("WF_INVALID_OPTION", "run must be a function", { details: { field: "run" } });
    }
    if (options.confirm !== undefined && typeof options.confirm !== "function") {
      throw new NexusError("WF_INVALID_OPTION", "confirm must be a function", { details: { field: "confirm" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("WF_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    this.#run = options.run;
    this.#confirm = options.confirm;
    this.#logger = options.logger === undefined ? new Logger({ scope: "workflow:executor" }) : options.logger.child("workflow:executor");
  }

  async execute(draft: WorkflowDraft): Promise<WorkflowExecutionResult> {
    const valid = validateWorkflowDraft(draft);
    const ordered = orderBlocks(valid.blocks, valid.edges);
    const startedAt = new Date().toISOString();
    const outputs = new Map<string, unknown>();
    const steps: WorkflowStepResult[] = [];
    const context: WorkflowRunContext = { workflow: valid.name, outputs };
    for (const block of ordered) {
      if (block.config.destructive) {
        if (this.#confirm === undefined) {
          throw new NexusError("WF_EXECUTION_FAILED", `Block ${block.id} is destructive and needs confirmation`, {
            details: { blockId: block.id, reason: "confirmation_required" },
          });
        }
        let confirmed: boolean;
        try {
          confirmed = await this.#confirm(block);
        } catch (error) {
          throw new NexusError("WF_EXECUTION_FAILED", `Confirmation for block ${block.id} failed`, {
            cause: toError(error),
            details: { blockId: block.id },
          });
        }
        if (confirmed !== true) {
          throw new NexusError("WF_CANCELLED", `Block ${block.id} was not confirmed`, { details: { blockId: block.id } });
        }
      }
      let output: unknown;
      try {
        output = await this.#run(block, context);
      } catch (error) {
        const failure = toError(error);
        throw new NexusError("WF_STEP_FAILED", `Block ${block.id} failed: ${failure.message}`, {
          cause: failure,
          details: { blockId: block.id },
        });
      }
      outputs.set(block.id, output);
      steps.push(Object.freeze({ blockId: block.id, label: block.label, status: "completed" as const, output }));
      this.#logger.info("Workflow block completed", { workflow: valid.name, blockId: block.id });
    }
    const finishedAt = new Date().toISOString();
    this.#logger.info("Workflow completed", { workflow: valid.name, steps: steps.length });
    return Object.freeze({
      workflow: valid.name,
      status: "completed" as const,
      steps: Object.freeze(steps),
      startedAt,
      finishedAt,
    });
  }
}

export function createWorkflowExecutor(options: WorkflowExecutorOptions): WorkflowExecutorImpl {
  return new WorkflowExecutorImpl(options);
}
