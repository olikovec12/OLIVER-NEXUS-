/**
 * Error codes produced by NEXUS CORE. Every error thrown by the engine is a
 * `NexusError` carrying one of these codes, so callers can branch on `code`
 * instead of parsing messages.
 */
export const NexusErrorCodes = [
  "CORE_INVALID_STATE",
  "MODULE_INVALID",
  "MODULE_DUPLICATE",
  "MODULE_NOT_FOUND",
  "MODULE_DEPENDENCY_MISSING",
  "MODULE_DEPENDENCY_CYCLE",
  "MODULE_HAS_DEPENDENTS",
  "MODULE_INIT_FAILED",
  "MODULE_STOP_FAILED",
  "MODULE_TIMEOUT",
  "CONFIG_INVALID",
  "CONFIG_UNKNOWN_KEY",
  "CONFIG_FROZEN",
  "EVENT_INVALID",
  "EVENT_LISTENER_FAILED",
  "COMM_PARTICIPANT_INVALID",
  "COMM_PARTICIPANT_DUPLICATE",
  "COMM_PARTICIPANT_NOT_FOUND",
  "COMM_MESSAGE_INVALID",
  "COMM_SENDER_UNKNOWN",
  "COMM_RECIPIENT_UNKNOWN",
  "COMM_UNAUTHORIZED",
  "COMM_SPOOFING",
  "COMM_NO_HANDLER",
  "COMM_DELIVERY_FAILED",
  "COMM_CHANNEL_INVALID",
  "COMM_CHANNEL_DUPLICATE",
  "COMM_CHANNEL_NOT_FOUND",
  "COMM_REQUEST_TIMEOUT",
  "COMM_REQUEST_REJECTED",
  "COMM_REQUEST_CANCELLED",
  "COMM_RESPONSE_UNMATCHED",
  "COMM_CORRELATION_CONFLICT",
  "COMM_INVALID_OPTION",
] as const;

export type NexusErrorCode = (typeof NexusErrorCodes)[number];

export type NexusErrorDetails = Readonly<Record<string, unknown>>;

export interface NexusErrorOptions {
  readonly cause?: unknown;
  readonly details?: NexusErrorDetails;
}

export class NexusError extends Error {
  readonly code: NexusErrorCode;
  readonly details: NexusErrorDetails;

  constructor(code: NexusErrorCode, message: string, options: NexusErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "NexusError";
    this.code = code;
    this.details = Object.freeze({ ...(options.details ?? {}) });
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
      cause: this.cause instanceof Error ? { name: this.cause.name, message: this.cause.message } : this.cause,
    };
  }
}

export function isNexusError(value: unknown, code?: NexusErrorCode): value is NexusError {
  return value instanceof NexusError && (code === undefined || value.code === code);
}

/** Normalizes any thrown value into an `Error` so it can be logged and wrapped safely. */
export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "string") return new Error(value);
  try {
    return new Error(`Non-error value thrown: ${JSON.stringify(value)}`);
  } catch {
    return new Error("Non-error value thrown");
  }
}
