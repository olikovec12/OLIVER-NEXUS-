import { NexusError } from "../../core/engine/index.ts";
import { orderTasks } from "../ai/task-planning.ts";
import type { PlannedTask, TaskPlan } from "../ai/task-planning.ts";

export interface WorkflowBlockDraftConfig {
  readonly taskId: string;
  readonly connector: string | null;
  readonly operation: string | null;
  readonly description: string;
  readonly destructive: boolean;
}

/** A block in a generated workflow. One plan step maps to one task block. */
export interface WorkflowBlockDraft {
  readonly id: string;
  readonly type: "task";
  readonly label: string;
  readonly config: WorkflowBlockDraftConfig;
}

export interface WorkflowEdge {
  readonly from: string;
  readonly to: string;
}

/** A workflow draft built from a task plan. Data only, not yet executable. */
export interface WorkflowDraft {
  readonly name: string;
  readonly description: string;
  readonly goal: string;
  readonly blocks: readonly WorkflowBlockDraft[];
  readonly edges: readonly WorkflowEdge[];
}

export interface GenerateWorkflowOptions {
  readonly name?: string;
  readonly description?: string;
}

function invalidPlan(message: string, details?: Record<string, unknown>): NexusError {
  return new NexusError("WF_PLAN_INVALID", message, details === undefined ? {} : { details });
}

function validatePlan(plan: unknown): TaskPlan {
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) {
    throw invalidPlan("Plan must be an object");
  }
  const candidate = plan as Record<string, unknown>;
  if (typeof candidate.goal !== "string" || candidate.goal.trim().length === 0) {
    throw invalidPlan("Plan goal must be a non-empty string", { field: "goal" });
  }
  if (!Array.isArray(candidate.steps)) {
    throw invalidPlan("Plan must have a steps array", { field: "steps" });
  }
  const steps: PlannedTask[] = candidate.steps.map((item: unknown, index: number) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw invalidPlan(`Step ${index} must be an object`, { index });
    }
    const step = item as Record<string, unknown>;
    if (typeof step.title !== "string" || step.title.trim().length === 0) {
      throw invalidPlan(`Step ${index} title must be a non-empty string`, { index, field: "title" });
    }
    if (typeof step.description !== "string") {
      throw invalidPlan(`Step ${index} description must be a string`, { index, field: "description" });
    }
    if (step.connector !== undefined && step.connector !== null && typeof step.connector !== "string") {
      throw invalidPlan(`Step ${index} connector must be a string or null`, { index, field: "connector" });
    }
    if (step.operation !== undefined && step.operation !== null && typeof step.operation !== "string") {
      throw invalidPlan(`Step ${index} operation must be a string or null`, { index, field: "operation" });
    }
    if (step.destructive !== undefined && typeof step.destructive !== "boolean") {
      throw invalidPlan(`Step ${index} destructive must be a boolean`, { index, field: "destructive" });
    }
    return {
      id: step.id as string,
      title: step.title.trim(),
      description: step.description,
      dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn : [],
      connector: typeof step.connector === "string" && step.connector.length > 0 ? step.connector : null,
      operation: typeof step.operation === "string" && step.operation.length > 0 ? step.operation : null,
      destructive: step.destructive === true,
    };
  });
  const checked: TaskPlan = {
    goal: candidate.goal.trim(),
    steps,
    notes: [],
  };
  try {
    orderTasks(checked);
  } catch (error) {
    throw invalidPlan(error instanceof Error ? error.message : "Plan is invalid", { cause: error });
  }
  return checked;
}

/**
 * Turns a task plan into a workflow draft: one task block per step, in
 * dependency order, and one edge per dependency.
 */
export function generateWorkflow(plan: TaskPlan, options: GenerateWorkflowOptions = {}): WorkflowDraft {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new NexusError("WF_INVALID_OPTION", "Workflow options must be an object");
  }
  if (options.name !== undefined && (typeof options.name !== "string" || options.name.trim().length === 0)) {
    throw new NexusError("WF_INVALID_OPTION", "name must be a non-empty string", { details: { field: "name" } });
  }
  if (options.description !== undefined && typeof options.description !== "string") {
    throw new NexusError("WF_INVALID_OPTION", "description must be a string", { details: { field: "description" } });
  }
  const valid = validatePlan(plan);
  const ordered = orderTasks(valid);
  const blocks: WorkflowBlockDraft[] = ordered.map((step) => ({
    id: step.id,
    type: "task",
    label: step.title,
    config: {
      taskId: step.id,
      connector: step.connector,
      operation: step.operation,
      description: step.description,
      destructive: step.destructive,
    },
  }));
  const edges: WorkflowEdge[] = [];
  const seen = new Set<string>();
  for (const step of ordered) {
    for (const dependency of new Set(step.dependsOn)) {
      const key = `${dependency}->${step.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: dependency, to: step.id });
    }
  }
  return {
    name: options.name === undefined ? valid.goal : options.name.trim(),
    description: options.description === undefined ? "" : options.description,
    goal: valid.goal,
    blocks,
    edges,
  };
}
