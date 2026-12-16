import type { NexusErrorDetails } from "../engine/index.ts";

/** A permission name such as `files.write`, a namespace wildcard `files.*`, or `*` for everything. */
export type Permission = string;

export const SECURITY_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
export const PERMISSION_PATTERN = /^(\*|[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*(?:\.\*)?)$/;

export const SECURITY_EVENT_TYPES = [
  "user",
  "role",
  "session",
  "authorization",
  "module",
  "confirmation",
  "secret",
  "config",
  "file",
  "system",
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

export const SECURITY_SEVERITIES = ["info", "warning", "critical"] as const;
export type SecuritySeverity = (typeof SECURITY_SEVERITIES)[number];

export interface RoleInput {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly permissions: readonly string[];
}

export interface Role {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly permissions: readonly string[];
  readonly builtIn: boolean;
}

export interface CreateUserInput {
  readonly id?: string;
  readonly name: string;
  readonly roles?: readonly string[];
  readonly disabled?: boolean;
}

export interface UpdateUserInput {
  readonly name?: string;
  readonly roles?: readonly string[];
  readonly disabled?: boolean;
}

export interface User {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly string[];
  readonly disabled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Session {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/** Result of creating a session. The token is returned only once and is never stored in plain text. */
export interface CreatedSession {
  readonly token: string;
  readonly session: Session;
}

export interface SecurityEvent {
  readonly id: string;
  readonly timestamp: string;
  readonly type: SecurityEventType;
  readonly severity: SecuritySeverity;
  readonly actor: string;
  readonly action: string;
  readonly resource?: string;
  readonly success: boolean;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface SecurityEventInput {
  readonly type: SecurityEventType;
  readonly severity?: SecuritySeverity;
  readonly actor: string;
  readonly action: string;
  readonly resource?: string;
  readonly success: boolean;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface AuditQuery {
  readonly type?: SecurityEventType;
  readonly severity?: SecuritySeverity;
  readonly actor?: string;
  readonly action?: string;
  readonly success?: boolean;
  readonly text?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ConfirmationRequestInput {
  readonly operation: string;
  readonly resource?: string;
  /** Actor that wants to run the operation: a user id or `module:<id>`. */
  readonly requestedBy: string;
  readonly reason?: string;
  readonly expiresInMs?: number;
}

export type ConfirmationStatus = "pending" | "approved" | "denied" | "expired";

export interface ConfirmationRequest {
  readonly id: string;
  readonly operation: string;
  readonly resource?: string;
  readonly requestedBy: string;
  readonly reason?: string;
  readonly status: ConfirmationStatus;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly decidedAt?: string;
  readonly decidedBy?: string;
}

export interface ModulePermissionInfo {
  readonly moduleId: string;
  readonly permissions: readonly string[];
}

export interface ExecuteRequest<T> {
  /** Token from `createSession()`. Exactly one of `sessionToken` and `moduleId` is required. */
  readonly sessionToken?: string;
  /** Registered module id. Exactly one of `sessionToken` and `moduleId` is required. */
  readonly moduleId?: string;
  readonly permission: string;
  /** Operation name, for example `files.delete`. Also matched against the confirmation. */
  readonly operation: string;
  readonly resource?: string;
  /** When `true`, an approved confirmation that matches this operation is required. */
  readonly destructive?: boolean;
  readonly confirmationId?: string;
  readonly action: () => T | Promise<T>;
}

export interface SecurityFailureDetails extends NexusErrorDetails {
  readonly field?: string;
}
