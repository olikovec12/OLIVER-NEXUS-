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
  "FILE_INVALID_PATH",
  "FILE_OUTSIDE_ROOT",
  "FILE_INVALID_OPTION",
  "FILE_NOT_FOUND",
  "FILE_ALREADY_EXISTS",
  "FILE_NOT_A_FILE",
  "FILE_NOT_A_DIRECTORY",
  "FILE_DIRECTORY_NOT_EMPTY",
  "FILE_PERMISSION_DENIED",
  "FILE_AUTHORIZATION_REQUIRED",
  "FILE_OPERATION_FAILED",
  "PROJECT_INVALID",
  "PROJECT_INVALID_OPTION",
  "PROJECT_NOT_FOUND",
  "PROJECT_DUPLICATE",
  "PROJECT_INVALID_STATE",
  "PROJECT_DIRECTORY_MISSING",
  "PROJECT_DIRECTORY_EXISTS",
  "DB_INVALID_OPTION",
  "DB_CONNECTION_FAILED",
  "DB_NOT_OPEN",
  "DB_ALREADY_OPEN",
  "DB_QUERY_FAILED",
  "DB_NOT_FOUND",
  "DB_DUPLICATE",
  "DB_INVALID_RECORD",
  "DB_TRANSACTION_FAILED",
  "DB_MIGRATION_FAILED",
  "DB_INTEGRITY_FAILED",
  "DB_BACKUP_FAILED",
  "DB_RESTORE_FAILED",
  "SEC_INVALID_OPTION",
  "SEC_USER_NOT_FOUND",
  "SEC_USER_EXISTS",
  "SEC_ROLE_NOT_FOUND",
  "SEC_ROLE_EXISTS",
  "SEC_AUTHENTICATION_FAILED",
  "SEC_PERMISSION_DENIED",
  "SEC_MODULE_DENIED",
  "SEC_CONFIRMATION_REQUIRED",
  "SEC_CONFIRMATION_INVALID",
  "SEC_CONFIRMATION_EXPIRED",
  "SEC_SECRET_NOT_FOUND",
  "SEC_SECRET_STORE_FAILED",
  "SEC_STORAGE_FAILED",
  "SEC_INSECURE_PATH",
  "SEC_OPERATION_FAILED",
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
