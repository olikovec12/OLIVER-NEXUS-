import { NexusError } from "../../core/engine/index.ts";
import type { WorkflowExecutionResult, WorkflowStepResult } from "./execution.ts";

export type WorkflowHistoryStatus = "completed" | "failed" | "cancelled";

export interface WorkflowHistoryError {
  readonly code: string;
  readonly message: string;
}

export interface WorkflowHistoryInput {
  readonly workflow: string;
  readonly status: WorkflowHistoryStatus;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly steps: readonly WorkflowStepResult[];
  readonly error?: WorkflowHistoryError | null;
}

export interface WorkflowHistoryEntry extends WorkflowHistoryInput {
  readonly id: string;
  readonly error: WorkflowHistoryError | null;
}

export interface WorkflowHistoryOptions {
  /** Maximum number of kept entries. Oldest entries are dropped first. Defaults to 100. */
  readonly maxEntries?: number;
}

export interface WorkflowHistoryFilter {
  readonly workflow?: string;
  readonly status?: WorkflowHistoryStatus;
}

const STATUSES: readonly WorkflowHistoryStatus[] = ["completed", "failed", "cancelled"];

function historyError(message: string, details?: Record<string, unknown>): NexusError {
  return new NexusError("WF_HISTORY_FAILED", message, details === undefined ? {} : { details });
}

function validateDate(value: unknown, field: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw historyError(`${field} must be a valid date string`, { field });
  }
  return value;
}

function validateSteps(value: unknown): WorkflowStepResult[] {
  if (!Array.isArray(value)) {
    throw historyError("steps must be an array", { field: "steps" });
  }
  return value.map((item: unknown, index: number) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw historyError(`Step ${index} must be an object`, { index });
    }
    const step = item as Record<string, unknown>;
    if (typeof step.blockId !== "string" || step.blockId.length === 0) {
      throw historyError(`Step ${index} blockId must be a non-empty string`, { index, field: "blockId" });
    }
    if (typeof step.label !== "string" || step.label.length === 0) {
      throw historyError(`Step ${index} label must be a non-empty string`, { index, field: "label" });
    }
    if (step.status !== "completed") {
      throw historyError(`Step ${index} status must be completed`, { index, field: "status" });
    }
    return Object.freeze({ blockId: step.blockId, label: step.label, status: "completed" as const, output: step.output });
  });
}

function validateEntry(input: unknown): Omit<WorkflowHistoryEntry, "id"> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw historyError("History entry must be an object");
  }
  const value = input as Record<string, unknown>;
  if (typeof value.workflow !== "string" || value.workflow.trim().length === 0) {
    throw historyError("workflow must be a non-empty string", { field: "workflow" });
  }
  if (!STATUSES.includes(value.status as WorkflowHistoryStatus)) {
    throw historyError("status must be completed, failed or cancelled", { field: "status" });
  }
  const startedAt = validateDate(value.startedAt, "startedAt");
  const finishedAt = validateDate(value.finishedAt, "finishedAt");
  const steps = validateSteps(value.steps);
  let error: WorkflowHistoryError | null = null;
  if (value.error !== undefined && value.error !== null) {
    if (typeof value.error !== "object" || Array.isArray(value.error)) {
      throw historyError("error must be an object or null", { field: "error" });
    }
    const raw = value.error as Record<string, unknown>;
    if (typeof raw.code !== "string" || raw.code.length === 0 || typeof raw.message !== "string") {
      throw historyError("error must have string code and message", { field: "error" });
    }
    error = Object.freeze({ code: raw.code, message: raw.message });
  }
  return {
    workflow: value.workflow.trim(),
    status: value.status as WorkflowHistoryStatus,
    startedAt,
    finishedAt,
    steps: Object.freeze(steps),
    error,
  };
}

/** Converts a successful execution result into a history entry input. */
export function historyEntryFromResult(result: WorkflowExecutionResult): WorkflowHistoryInput {
  if (typeof result !== "object" || result === null) {
    throw new NexusError("WF_INVALID_OPTION", "result must be a workflow execution result");
  }
  return {
    workflow: result.workflow,
    status: "completed",
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    steps: result.steps,
    error: null,
  };
}

/** In-memory list of workflow runs. The oldest entries are dropped over the limit. */
export class WorkflowHistoryImpl {
  readonly #maxEntries: number;
  readonly #entries: WorkflowHistoryEntry[] = [];
  #nextId = 1;

  constructor(options: WorkflowHistoryOptions = {}) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("WF_INVALID_OPTION", "History options must be an object");
    }
    const maxEntries = options.maxEntries === undefined ? 100 : options.maxEntries;
    if (typeof maxEntries !== "number" || !Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new NexusError("WF_INVALID_OPTION", "maxEntries must be an integer of at least 1", { details: { field: "maxEntries" } });
    }
    this.#maxEntries = maxEntries;
  }

  record(input: WorkflowHistoryInput): WorkflowHistoryEntry {
    const valid = validateEntry(input);
    const id = `run-${this.#nextId}`;
    this.#nextId += 1;
    const entry: WorkflowHistoryEntry = Object.freeze({ ...valid, id });
    this.#entries.push(entry);
    while (this.#entries.length > this.#maxEntries) {
      this.#entries.shift();
    }
    return entry;
  }

  list(filter: WorkflowHistoryFilter = {}): WorkflowHistoryEntry[] {
    if (typeof filter !== "object" || filter === null || Array.isArray(filter)) {
      throw new NexusError("WF_INVALID_OPTION", "Filter must be an object");
    }
    if (filter.workflow !== undefined && typeof filter.workflow !== "string") {
      throw new NexusError("WF_INVALID_OPTION", "workflow filter must be a string", { details: { field: "workflow" } });
    }
    if (filter.status !== undefined && !STATUSES.includes(filter.status)) {
      throw new NexusError("WF_INVALID_OPTION", "status filter must be completed, failed or cancelled", { details: { field: "status" } });
    }
    return this.#entries.filter(
      (entry) =>
        (filter.workflow === undefined || entry.workflow === filter.workflow) &&
        (filter.status === undefined || entry.status === filter.status),
    );
  }

  get(id: string): WorkflowHistoryEntry {
    const entry = typeof id === "string" ? this.#entries.find((item) => item.id === id) : undefined;
    if (entry === undefined) {
      throw new NexusError("WF_NOT_FOUND", `History entry not found: ${String(id)}`, { details: { id } });
    }
    return entry;
  }

  remove(id: string): void {
    const index = typeof id === "string" ? this.#entries.findIndex((item) => item.id === id) : -1;
    if (index === -1) {
      throw new NexusError("WF_NOT_FOUND", `History entry not found: ${String(id)}`, { details: { id } });
    }
    this.#entries.splice(index, 1);
  }

  clear(): void {
    this.#entries.length = 0;
  }

  count(): number {
    return this.#entries.length;
  }
}

export function createWorkflowHistory(options: WorkflowHistoryOptions = {}): WorkflowHistoryImpl {
  return new WorkflowHistoryImpl(options);
}
