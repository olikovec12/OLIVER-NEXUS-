import { randomBytes } from "node:crypto";
import { redact, type Logger } from "../engine/index.ts";
import type { AuditQuery, SecurityEvent, SecurityEventInput, SecurityEventType, SecuritySeverity } from "./types.ts";
import { SECURITY_EVENT_TYPES, SECURITY_SEVERITIES } from "./types.ts";
import { assertOptionsObject, invalidOption, validateNonNegativeInteger, validateText } from "./validation.ts";

export interface AuditLogOptions {
  readonly logger?: Logger;
  readonly clock?: () => Date;
  readonly generateId?: () => string;
  readonly maxEntries?: number;
  readonly onEvent?: (event: SecurityEvent) => void;
}

function validateType(value: unknown, field: string): SecurityEventType {
  if (typeof value !== "string" || !(SECURITY_EVENT_TYPES as readonly string[]).includes(value)) {
    throw invalidOption(`${field} must be one of: ${SECURITY_EVENT_TYPES.join(", ")}`, { field });
  }
  return value as SecurityEventType;
}

function validateSeverity(value: unknown, field: string): SecuritySeverity {
  if (typeof value !== "string" || !(SECURITY_SEVERITIES as readonly string[]).includes(value)) {
    throw invalidOption(`${field} must be one of: ${SECURITY_SEVERITIES.join(", ")}`, { field });
  }
  return value as SecuritySeverity;
}

/**
 * In-memory audit trail of security-relevant events. Every event is redacted
 * before it is stored, written to the logger or passed to listeners, so
 * secrets never reach the audit log.
 */
export class SecurityAuditLog {
  readonly #events: SecurityEvent[] = [];
  readonly #logger: Logger | undefined;
  readonly #clock: () => Date;
  readonly #generateId: () => string;
  readonly #maxEntries: number;
  readonly #onEvent: ((event: SecurityEvent) => void) | undefined;

  constructor(options: AuditLogOptions = {}) {
    const opts = assertOptionsObject(options);
    if (opts["logger"] !== undefined && (typeof opts["logger"] !== "object" || opts["logger"] === null)) {
      throw invalidOption("logger must be a Logger", { field: "logger" });
    }
    if (opts["clock"] !== undefined && typeof opts["clock"] !== "function") {
      throw invalidOption("clock must be a function", { field: "clock" });
    }
    if (opts["generateId"] !== undefined && typeof opts["generateId"] !== "function") {
      throw invalidOption("generateId must be a function", { field: "generateId" });
    }
    if (opts["onEvent"] !== undefined && typeof opts["onEvent"] !== "function") {
      throw invalidOption("onEvent must be a function", { field: "onEvent" });
    }
    const maxEntries = opts["maxEntries"] ?? 10_000;
    if (typeof maxEntries !== "number" || !Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw invalidOption("maxEntries must be a positive integer", { field: "maxEntries" });
    }
    this.#logger = opts["logger"] as Logger | undefined;
    this.#clock = (opts["clock"] as (() => Date) | undefined) ?? (() => new Date());
    this.#generateId = (opts["generateId"] as (() => string) | undefined) ?? (() => `evt-${randomBytes(8).toString("hex")}`);
    this.#maxEntries = maxEntries;
    this.#onEvent = opts["onEvent"] as ((event: SecurityEvent) => void) | undefined;
  }

  record(input: SecurityEventInput): SecurityEvent {
    if (typeof input !== "object" || input === null) throw invalidOption("event must be an object", { field: "event" });
    const type = validateType(input.type, "type");
    const severity = input.severity === undefined ? "info" : validateSeverity(input.severity, "severity");
    const actor = validateText(input.actor, "actor", 128);
    const action = validateText(input.action, "action", 128);
    const message = validateText(input.message, "message", 512);
    if (typeof input.success !== "boolean") throw invalidOption("success must be a boolean", { field: "success" });
    if (input.resource !== undefined && typeof input.resource !== "string") {
      throw invalidOption("resource must be a string", { field: "resource" });
    }
    if (input.details !== undefined && (typeof input.details !== "object" || input.details === null || Array.isArray(input.details))) {
      throw invalidOption("details must be an object", { field: "details" });
    }
    const details = redact(input.details ?? {}) as Readonly<Record<string, unknown>>;
    const event: SecurityEvent = Object.freeze({
      id: this.#generateId(),
      timestamp: this.#clock().toISOString(),
      type,
      severity,
      actor: redact(actor) as string,
      action: redact(action) as string,
      ...(input.resource === undefined ? {} : { resource: redact(input.resource) as string }),
      success: input.success,
      message: redact(message) as string,
      details: Object.freeze({ ...details }),
    });
    this.#events.push(event);
    if (this.#events.length > this.#maxEntries) this.#events.splice(0, this.#events.length - this.#maxEntries);
    try {
      if (severity === "critical" || !event.success) {
        this.#logger?.warn(`Security audit: ${event.action}`, { event });
      } else if (severity === "warning") {
        this.#logger?.warn(`Security audit: ${event.action}`, { event });
      } else {
        this.#logger?.debug(`Security audit: ${event.action}`, { event });
      }
    } catch {
      // Logging must never break the audited operation.
    }
    try {
      this.#onEvent?.(event);
    } catch {
      // A listener must never break the audited operation.
    }
    return event;
  }

  get(id: string): SecurityEvent | undefined {
    return typeof id === "string" ? this.#events.find((event) => event.id === id) : undefined;
  }

  /** Returns events oldest first. */
  list(query: AuditQuery = {}): SecurityEvent[] {
    if (typeof query !== "object" || query === null || Array.isArray(query)) {
      throw invalidOption("query must be an object", { field: "query" });
    }
    const type = query.type === undefined ? undefined : validateType(query.type, "type");
    const severity = query.severity === undefined ? undefined : validateSeverity(query.severity, "severity");
    const limit = query.limit === undefined ? undefined : validateNonNegativeInteger(query.limit, "limit");
    const offset = query.offset === undefined ? 0 : validateNonNegativeInteger(query.offset, "offset");
    if (limit === 0) throw invalidOption("limit must be a positive integer", { field: "limit" });
    const needle = query.text === undefined ? undefined : String(query.text).toLowerCase();
    let result = this.#events.filter((event) => {
      if (type !== undefined && event.type !== type) return false;
      if (severity !== undefined && event.severity !== severity) return false;
      if (query.actor !== undefined && event.actor !== query.actor) return false;
      if (query.action !== undefined && event.action !== query.action) return false;
      if (query.success !== undefined && event.success !== query.success) return false;
      if (needle !== undefined && needle.length > 0) {
        const haystack = `${event.action} ${event.message} ${event.actor} ${event.resource ?? ""} ${JSON.stringify(event.details)}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    result = result.slice(offset, limit === undefined ? undefined : offset + limit);
    return result;
  }

  count(): number {
    return this.#events.length;
  }
}
