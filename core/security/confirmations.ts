import { randomBytes } from "node:crypto";
import { NexusError } from "../engine/index.ts";
import type { ConfirmationRequest, ConfirmationRequestInput, ConfirmationStatus } from "./types.ts";
import {
  assertOptionsObject,
  invalidOption,
  validatePositiveNumber,
  validateText,
} from "./validation.ts";

export interface ConfirmationManagerOptions {
  readonly clock?: () => Date;
  readonly generateId?: () => string;
  readonly defaultTtlMs?: number;
}

interface StoredConfirmation {
  readonly id: string;
  readonly operation: string;
  readonly resource?: string;
  readonly requestedBy: string;
  readonly reason?: string;
  status: ConfirmationStatus;
  readonly createdAt: string;
  readonly expiresAt: string;
  decidedAt?: string;
  decidedBy?: string;
}

function freeze(record: StoredConfirmation): ConfirmationRequest {
  return Object.freeze({
    id: record.id,
    operation: record.operation,
    ...(record.resource === undefined ? {} : { resource: record.resource }),
    requestedBy: record.requestedBy,
    ...(record.reason === undefined ? {} : { reason: record.reason }),
    status: record.status,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.decidedAt === undefined ? {} : { decidedAt: record.decidedAt }),
    ...(record.decidedBy === undefined ? {} : { decidedBy: record.decidedBy }),
  });
}

/**
 * Holds requests for explicit user confirmation of dangerous or irreversible
 * operations. A request must be approved before the operation may run, and
 * each approval is consumed by one operation.
 */
export class ConfirmationManager {
  readonly #confirmations = new Map<string, StoredConfirmation>();
  readonly #clock: () => Date;
  readonly #generateId: () => string;
  readonly #defaultTtlMs: number;

  constructor(options: ConfirmationManagerOptions = {}) {
    const opts = assertOptionsObject(options);
    if (opts["clock"] !== undefined && typeof opts["clock"] !== "function") {
      throw invalidOption("clock must be a function", { field: "clock" });
    }
    if (opts["generateId"] !== undefined && typeof opts["generateId"] !== "function") {
      throw invalidOption("generateId must be a function", { field: "generateId" });
    }
    this.#clock = (opts["clock"] as (() => Date) | undefined) ?? (() => new Date());
    this.#generateId = (opts["generateId"] as (() => string) | undefined) ?? (() => `cfm-${randomBytes(8).toString("hex")}`);
    this.#defaultTtlMs = opts["defaultTtlMs"] === undefined ? 5 * 60_000 : validatePositiveNumber(opts["defaultTtlMs"], "defaultTtlMs");
  }

  request(input: ConfirmationRequestInput): ConfirmationRequest {
    if (typeof input !== "object" || input === null) throw invalidOption("Confirmation input must be an object", { field: "confirmation" });
    const operation = validateText(input.operation, "operation", 128);
    const requestedBy = validateText(input.requestedBy, "requestedBy", 128);
    if (input.resource !== undefined && typeof input.resource !== "string") {
      throw invalidOption("resource must be a string", { field: "resource" });
    }
    const reason = input.reason === undefined ? undefined : validateText(input.reason, "reason", 512);
    const ttlMs = input.expiresInMs === undefined ? this.#defaultTtlMs : validatePositiveNumber(input.expiresInMs, "expiresInMs");
    const now = this.#clock().getTime();
    const id = validateIdFromGenerator(this.#generateId());
    if (this.#confirmations.has(id)) throw invalidOption(`Confirmation id already exists: ${id}`, { field: "id" });
    const record: StoredConfirmation = {
      id,
      operation,
      ...(input.resource === undefined ? {} : { resource: input.resource }),
      requestedBy,
      ...(reason === undefined ? {} : { reason }),
      status: "pending",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    };
    this.#confirmations.set(id, record);
    return freeze(record);
  }

  get(id: string): ConfirmationRequest | undefined {
    if (typeof id !== "string") return undefined;
    const record = this.#confirmations.get(id);
    if (record === undefined) return undefined;
    this.#refreshExpiry(record);
    return freeze(record);
  }

  require(id: string): ConfirmationRequest {
    const record = this.get(id);
    if (record === undefined) {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation not found: ${String(id)}`, { details: { confirmationId: id } });
    }
    return record;
  }

  list(): ConfirmationRequest[] {
    const result: ConfirmationRequest[] = [];
    for (const record of this.#confirmations.values()) {
      this.#refreshExpiry(record);
      result.push(freeze(record));
    }
    return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  /** Approves a pending request. Throws `SEC_CONFIRMATION_INVALID` or `SEC_CONFIRMATION_EXPIRED`. */
  approve(id: string, approver: string): ConfirmationRequest {
    const record = this.#pending(id);
    const actor = validateText(approver, "approver", 128);
    record.status = "approved";
    record.decidedAt = this.#clock().toISOString();
    record.decidedBy = actor;
    return freeze(record);
  }

  deny(id: string, approver: string): ConfirmationRequest {
    const record = this.#pending(id);
    const actor = validateText(approver, "approver", 128);
    record.status = "denied";
    record.decidedAt = this.#clock().toISOString();
    record.decidedBy = actor;
    return freeze(record);
  }

  /** Checks an approved confirmation for one operation and consumes it. */
  consume(id: string, expected: { operation: string; resource?: string; actor: string }): ConfirmationRequest {
    const record = this.#confirmations.get(id);
    if (record === undefined) {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation not found: ${String(id)}`, { details: { confirmationId: id } });
    }
    this.#refreshExpiry(record);
    if (record.status === "expired") {
      throw new NexusError("SEC_CONFIRMATION_EXPIRED", `Confirmation expired: ${id}`, { details: { confirmationId: id } });
    }
    if (record.status !== "approved") {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation is not approved: ${id}`, {
        details: { confirmationId: id, status: record.status },
      });
    }
    if (record.operation !== expected.operation || record.requestedBy !== expected.actor) {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation does not match this operation or actor: ${id}`, {
        details: { confirmationId: id, operation: expected.operation },
      });
    }
    if (record.resource !== expected.resource && !(record.resource === undefined && expected.resource === undefined)) {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation does not match this resource: ${id}`, {
        details: { confirmationId: id },
      });
    }
    this.#confirmations.delete(id);
    return freeze({ ...record, status: "approved" });
  }

  purgeExpired(): number {
    let removed = 0;
    for (const [id, record] of this.#confirmations) {
      this.#refreshExpiry(record);
      if (record.status === "expired" || record.status === "denied") {
        this.#confirmations.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  #pending(id: string): StoredConfirmation {
    const record = this.#confirmations.get(id);
    if (record === undefined) {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation not found: ${String(id)}`, { details: { confirmationId: id } });
    }
    this.#refreshExpiry(record);
    if (record.status === "expired") {
      throw new NexusError("SEC_CONFIRMATION_EXPIRED", `Confirmation expired: ${id}`, { details: { confirmationId: id } });
    }
    if (record.status !== "pending") {
      throw new NexusError("SEC_CONFIRMATION_INVALID", `Confirmation was already decided: ${id}`, {
        details: { confirmationId: id, status: record.status },
      });
    }
    return record;
  }

  #refreshExpiry(record: StoredConfirmation): void {
    if ((record.status === "pending" || record.status === "approved") && this.#clock().getTime() >= Date.parse(record.expiresAt)) {
      record.status = "expired";
    }
  }
}

function validateIdFromGenerator(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) {
    throw invalidOption("generateId must return a non-empty string of at most 128 characters", { field: "generateId" });
  }
  return value;
}
