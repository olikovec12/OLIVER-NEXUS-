import { NexusError, toError } from "../../core/engine/index.ts";

export type RecoveryAction = "retry" | "abort";

export interface RetryPolicy {
  /** Total number of tries, including the first one. */
  readonly maxAttempts: number;
  readonly initialDelayMs: number;
  readonly multiplier: number;
  readonly maxDelayMs: number;
}

export interface RecoveryDecision {
  readonly action: RecoveryAction;
  /** Delay before the next try. Zero when the action is `abort`. */
  readonly delayMs: number;
  readonly attempt: number;
}

export interface RecoveryInfo {
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly error: Error;
  readonly delayMs: number;
}

export interface WithRetryOptions {
  /** Waits for the given number of milliseconds. Defaults to a timer. */
  readonly sleep?: (ms: number) => Promise<void> | void;
  /** Called before each retry. */
  readonly onRetry?: (info: RecoveryInfo) => void;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Checks a retry policy. Throws `WF_INVALID_OPTION` when a field is bad. */
export function validateRetryPolicy(policy: RetryPolicy): RetryPolicy {
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) {
    throw new NexusError("WF_INVALID_OPTION", "Retry policy must be an object");
  }
  const value = policy as unknown as Record<string, unknown>;
  if (!isFiniteNumber(value.maxAttempts) || !Number.isInteger(value.maxAttempts) || value.maxAttempts < 1) {
    throw new NexusError("WF_INVALID_OPTION", "maxAttempts must be an integer of at least 1", { details: { field: "maxAttempts" } });
  }
  if (!isFiniteNumber(value.initialDelayMs) || value.initialDelayMs < 0) {
    throw new NexusError("WF_INVALID_OPTION", "initialDelayMs must be a number of at least 0", { details: { field: "initialDelayMs" } });
  }
  if (!isFiniteNumber(value.multiplier) || value.multiplier < 1) {
    throw new NexusError("WF_INVALID_OPTION", "multiplier must be a number of at least 1", { details: { field: "multiplier" } });
  }
  if (!isFiniteNumber(value.maxDelayMs) || value.maxDelayMs < 0) {
    throw new NexusError("WF_INVALID_OPTION", "maxDelayMs must be a number of at least 0", { details: { field: "maxDelayMs" } });
  }
  return {
    maxAttempts: value.maxAttempts,
    initialDelayMs: value.initialDelayMs,
    multiplier: value.multiplier,
    maxDelayMs: value.maxDelayMs,
  };
}

/** Delay before the try after failed attempt `attempt` (1-based). */
export function retryDelay(attempt: number, policy: RetryPolicy): number {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new NexusError("WF_INVALID_OPTION", "attempt must be an integer of at least 1", { details: { field: "attempt" } });
  }
  const valid = validateRetryPolicy(policy);
  const raw = valid.initialDelayMs * valid.multiplier ** (attempt - 1);
  return Math.min(valid.maxDelayMs, Math.round(raw));
}

/** Decides whether a failed attempt should be tried again. */
export function decideRecovery(attempt: number, policy: RetryPolicy): RecoveryDecision {
  const valid = validateRetryPolicy(policy);
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new NexusError("WF_INVALID_OPTION", "attempt must be an integer of at least 1", { details: { field: "attempt" } });
  }
  if (attempt >= valid.maxAttempts) {
    return { action: "abort", delayMs: 0, attempt };
  }
  return { action: "retry", delayMs: retryDelay(attempt, valid), attempt };
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `operation` again after a failure until it succeeds or tries run out. */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T> | T,
  policy: RetryPolicy,
  options: WithRetryOptions = {},
): Promise<T> {
  if (typeof operation !== "function") {
    throw new NexusError("WF_INVALID_OPTION", "operation must be a function", { details: { field: "operation" } });
  }
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new NexusError("WF_INVALID_OPTION", "withRetry options must be an object");
  }
  if (options.sleep !== undefined && typeof options.sleep !== "function") {
    throw new NexusError("WF_INVALID_OPTION", "sleep must be a function", { details: { field: "sleep" } });
  }
  if (options.onRetry !== undefined && typeof options.onRetry !== "function") {
    throw new NexusError("WF_INVALID_OPTION", "onRetry must be a function", { details: { field: "onRetry" } });
  }
  const valid = validateRetryPolicy(policy);
  const sleep = options.sleep ?? defaultSleep;
  let lastError: Error = new Error("Operation failed");
  for (let attempt = 1; attempt <= valid.maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = toError(error);
      const decision = decideRecovery(attempt, valid);
      if (decision.action === "abort") break;
      options.onRetry?.({ attempt, maxAttempts: valid.maxAttempts, error: lastError, delayMs: decision.delayMs });
      await sleep(decision.delayMs);
    }
  }
  throw new NexusError("WF_STEP_FAILED", `Operation failed after ${valid.maxAttempts} attempt(s): ${lastError.message}`, {
    cause: lastError,
    details: { attempts: valid.maxAttempts },
  });
}
