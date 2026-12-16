import { createHash, randomBytes } from "node:crypto";
import { Logger, NexusError, toError, type EventBus, type EventMap } from "../engine/index.ts";
import { SecurityAuditLog } from "./audit.ts";
import { ConfirmationManager } from "./confirmations.ts";
import { SafeFileGuard, type FileConfirmFunction } from "./files.ts";
import { permissionMatches, RoleRegistry } from "./roles.ts";
import { SecretManager } from "./secrets.ts";
import { SecureConfigStore } from "./secure-config.ts";
import { UserManager, type UserManagerOptions } from "./users.ts";
import type {
  AuditQuery,
  ConfirmationRequest,
  ConfirmationRequestInput,
  CreatedSession,
  CreateUserInput,
  ExecuteRequest,
  ModulePermissionInfo,
  Role,
  RoleInput,
  SecurityEvent,
  Session,
  User,
} from "./types.ts";
import {
  assertOptionsObject,
  invalidOption,
  validateFunction,
  validateId,
  validatePermission,
  validatePermissionList,
  validatePositiveNumber,
  validateText,
} from "./validation.ts";

const MODULE_ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

export interface SecurityManagerOptions {
  readonly logger?: Logger;
  readonly events?: EventBus<EventMap>;
  readonly clock?: () => Date;
  readonly generateId?: () => string;
  readonly roles?: readonly RoleInput[];
  readonly secrets?: SecretManager;
  readonly config?: SecureConfigStore;
  readonly allowedRoots?: readonly string[];
  readonly confirm?: FileConfirmFunction;
  readonly sessionTtlMs?: number;
  readonly confirmationTtlMs?: number;
}

interface SessionRecord {
  readonly session: Session;
  readonly userId: string;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function validateModuleId(value: unknown): string {
  if (typeof value !== "string" || !MODULE_ID_PATTERN.test(value)) {
    throw invalidOption(`moduleId must match ${String(MODULE_ID_PATTERN)}`, { field: "moduleId" });
  }
  return value;
}

/**
 * Central security system: users, roles, sessions, permission checks for
 * users and modules, explicit confirmations for dangerous operations, an
 * audit log, encrypted secret storage, secure configuration and guarded file
 * access. `execute()` is the single entry point that prevents unauthorized
 * operations from running.
 */
export class SecurityManager {
  readonly roles: RoleRegistry;
  readonly users: UserManager;
  readonly audit: SecurityAuditLog;
  readonly confirmations: ConfirmationManager;
  readonly secrets: SecretManager;
  readonly config: SecureConfigStore;
  readonly files: SafeFileGuard;
  readonly #logger: Logger;
  readonly #clock: () => Date;
  readonly #sessionTtlMs: number;
  readonly #sessionsByToken = new Map<string, SessionRecord>();
  readonly #sessionIds = new Map<string, string>();
  readonly #modules = new Map<string, ModulePermissionInfo>();

  constructor(options: SecurityManagerOptions = {}) {
    const opts = assertOptionsObject(options);
    if (opts["logger"] !== undefined && (typeof opts["logger"] !== "object" || opts["logger"] === null)) {
      throw invalidOption("logger must be a Logger", { field: "logger" });
    }
    if (opts["events"] !== undefined && (typeof opts["events"] !== "object" || opts["events"] === null || typeof (opts["events"] as EventBus<EventMap>).emit !== "function")) {
      throw invalidOption("events must be an EventBus", { field: "events" });
    }
    if (opts["clock"] !== undefined) validateFunction(opts["clock"], "clock");
    if (opts["generateId"] !== undefined) validateFunction(opts["generateId"], "generateId");
    if (opts["confirm"] !== undefined) validateFunction(opts["confirm"], "confirm");
    if (opts["roles"] !== undefined && !Array.isArray(opts["roles"])) invalidOption("roles must be an array", { field: "roles" });
    if (opts["allowedRoots"] !== undefined && !Array.isArray(opts["allowedRoots"])) {
      throw invalidOption("allowedRoots must be an array of directory paths", { field: "allowedRoots" });
    }
    const secretsOption = opts["secrets"];
    if (secretsOption !== undefined && (typeof secretsOption !== "object" || secretsOption === null || typeof (secretsOption as SecretManager).get !== "function")) {
      throw invalidOption("secrets must be a SecretManager", { field: "secrets" });
    }
    const configOption = opts["config"];
    if (configOption !== undefined && (typeof configOption !== "object" || configOption === null || typeof (configOption as SecureConfigStore).get !== "function")) {
      throw invalidOption("config must be a SecureConfigStore", { field: "config" });
    }
    const sessionTtlMs = opts["sessionTtlMs"] === undefined ? 60 * 60_000 : validatePositiveNumber(opts["sessionTtlMs"], "sessionTtlMs");
    const confirmationTtlMs =
      opts["confirmationTtlMs"] === undefined ? 5 * 60_000 : validatePositiveNumber(opts["confirmationTtlMs"], "confirmationTtlMs");
    const clock = (opts["clock"] as (() => Date) | undefined) ?? (() => new Date());
    const generateId = opts["generateId"] as (() => string) | undefined;
    const logger = (opts["logger"] as Logger | undefined) ?? new Logger({ scope: "security" });
    const events = opts["events"] as EventBus<EventMap> | undefined;

    this.#logger = logger;
    this.#clock = clock;
    this.#sessionTtlMs = sessionTtlMs;

    this.audit = new SecurityAuditLog({
      logger,
      clock,
      ...(generateId === undefined ? {} : { generateId }),
      onEvent: (event) => {
        if (events !== undefined) void events.emit("security:event", event);
      },
    });

    this.roles = new RoleRegistry({
      ...(opts["roles"] === undefined ? {} : { roles: opts["roles"] as readonly RoleInput[] }),
      onChange: (event) => {
        this.audit.record({
          type: "role",
          actor: "system",
          action: event.action,
          resource: event.roleId,
          success: true,
          message: `Role ${event.roleId}: ${event.action}`,
        });
      },
    });

    const userOptions: UserManagerOptions = {
      roles: this.roles,
      clock,
      ...(generateId === undefined ? {} : { generateId }),
      onChange: (event) => {
        this.audit.record({
          type: "user",
          actor: "system",
          action: event.action,
          resource: event.userId,
          success: true,
          message: `User ${event.userId}: ${event.action}`,
        });
      },
    };
    this.users = new UserManager(userOptions);

    this.confirmations = new ConfirmationManager({
      clock,
      ...(generateId === undefined ? {} : { generateId }),
      defaultTtlMs: confirmationTtlMs,
    });

    this.secrets =
      (secretsOption as SecretManager | undefined) ??
      new SecretManager({
        clock,
        logger: logger.child("secrets"),
        onChange: (event) => {
          this.audit.record({
            type: "secret",
            actor: "system",
            action: event.action,
            ...(event.name === undefined ? {} : { resource: event.name }),
            success: true,
            message: event.name === undefined ? "Secret store cleared" : `Secret ${event.action}: ${event.name}`,
          });
        },
      });

    this.config =
      (configOption as SecureConfigStore | undefined) ??
      new SecureConfigStore({
        clock,
        logger: logger.child("config"),
        secrets: this.secrets,
        onChange: (event) => {
          this.audit.record({
            type: "config",
            actor: "system",
            action: event.action,
            resource: event.key,
            success: true,
            message: `Secure configuration ${event.action}: ${event.key}`,
            details: { sensitive: event.sensitive },
          });
        },
      });

    this.files = new SafeFileGuard({
      allowedRoots: (opts["allowedRoots"] as readonly string[] | undefined) ?? [],
      ...(opts["confirm"] === undefined ? {} : { confirm: opts["confirm"] as FileConfirmFunction }),
      logger: logger.child("files"),
      onChange: (event) => {
        this.audit.record({
          type: "file",
          severity: event.success ? "info" : "warning",
          actor: "system",
          action: event.action,
          resource: event.path,
          success: event.success,
          message: `File operation ${event.action} ${event.success ? "succeeded" : "failed"}`,
          details: event.confirmed === undefined ? {} : { confirmed: event.confirmed },
        });
      },
    });
  }

  // ------------------------------------------------------------------ sessions

  createSession(userId: string, options: { ttlMs?: number } = {}): CreatedSession {
    const user = this.users.requireUser(validateText(userId, "userId", 128));
    if (user.disabled) {
      this.audit.record({
        type: "session",
        severity: "warning",
        actor: user.id,
        action: "session.create",
        success: false,
        message: "Session creation refused for a disabled user",
      });
      throw new NexusError("SEC_AUTHENTICATION_FAILED", "User account is disabled", { details: { userId: user.id } });
    }
    const ttlMs = options.ttlMs === undefined ? this.#sessionTtlMs : validatePositiveNumber(options.ttlMs, "ttlMs");
    const token = randomBytes(32).toString("hex");
    const now = this.#clock().getTime();
    const session: Session = Object.freeze({
      id: `ses-${randomBytes(8).toString("hex")}`,
      userId: user.id,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    });
    const tokenHash = hashToken(token);
    this.#sessionsByToken.set(tokenHash, { session, userId: user.id });
    this.#sessionIds.set(session.id, tokenHash);
    this.audit.record({
      type: "session",
      actor: user.id,
      action: "session.created",
      resource: session.id,
      success: true,
      message: "Session created",
    });
    return Object.freeze({ token, session });
  }

  authenticate(token: string): Session {
    if (typeof token !== "string" || token.length === 0) throw this.#authenticationFailure("missing token");
    const tokenHash = hashToken(token);
    const record = this.#sessionsByToken.get(tokenHash);
    if (record === undefined) throw this.#authenticationFailure("unknown token");
    if (this.#clock().getTime() >= Date.parse(record.session.expiresAt)) {
      this.#sessionsByToken.delete(tokenHash);
      this.#sessionIds.delete(record.session.id);
      throw this.#authenticationFailure("expired session", record.userId);
    }
    const user = this.users.getUser(record.userId);
    if (user === undefined || user.disabled) throw this.#authenticationFailure("user unavailable", record.userId);
    return record.session;
  }

  revokeSession(sessionId: string): boolean {
    if (typeof sessionId !== "string") return false;
    const tokenHash = this.#sessionIds.get(sessionId);
    if (tokenHash === undefined) return false;
    const record = this.#sessionsByToken.get(tokenHash);
    this.#sessionIds.delete(sessionId);
    this.#sessionsByToken.delete(tokenHash);
    this.audit.record({
      type: "session",
      actor: record?.userId ?? "unknown",
      action: "session.revoked",
      resource: sessionId,
      success: true,
      message: "Session revoked",
    });
    return true;
  }

  listSessions(userId?: string): Session[] {
    const result: Session[] = [];
    for (const record of this.#sessionsByToken.values()) {
      if (userId !== undefined && record.userId !== userId) continue;
      result.push(record.session);
    }
    return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  // ---------------------------------------------------------------- user access

  permissionsForUser(userId: string): string[] {
    const user = this.users.requireUser(userId);
    if (user.disabled) return [];
    return this.roles.resolvePermissions(user.roles);
  }

  hasPermission(userId: string, permission: string): boolean {
    const validPermission = validatePermission(permission);
    const user = this.users.requireUser(userId);
    if (user.disabled) return false;
    return this.roles
      .resolvePermissions(user.roles)
      .some((granted) => permissionMatches(granted, validPermission));
  }

  authorizeUser(userId: string, permission: string, options: { resource?: string; operation?: string } = {}): void {
    const validPermission = validatePermission(permission);
    const user = this.users.requireUser(userId);
    const action = options.operation ?? "authorization.check";
    const allowed = !user.disabled && this.hasPermission(user.id, validPermission);
    if (!allowed) {
      this.audit.record({
        type: "authorization",
        severity: "warning",
        actor: user.id,
        action: "authorization.denied",
        ...(options.resource === undefined ? {} : { resource: options.resource }),
        success: false,
        message: `Permission denied: ${validPermission}`,
        details: { permission: validPermission, operation: action, disabled: user.disabled },
      });
      throw new NexusError("SEC_PERMISSION_DENIED", `User ${user.id} is not allowed to perform "${validPermission}"`, {
        details: {
          userId: user.id,
          permission: validPermission,
          operation: action,
          ...(options.resource === undefined ? {} : { resource: options.resource }),
        },
      });
    }
    this.audit.record({
      type: "authorization",
      actor: user.id,
      action: "authorization.granted",
      ...(options.resource === undefined ? {} : { resource: options.resource }),
      success: true,
      message: `Permission granted: ${validPermission}`,
      details: { permission: validPermission, operation: action },
    });
  }

  // ------------------------------------------------------------- module access

  registerModule(moduleId: string, permissions: readonly string[]): ModulePermissionInfo {
    const validModuleId = validateModuleId(moduleId);
    if (this.#modules.has(validModuleId)) {
      throw invalidOption(`Module already registered: ${validModuleId}`, { field: "moduleId" });
    }
    const validated = validatePermissionList(permissions, "permissions");
    const info: ModulePermissionInfo = Object.freeze({ moduleId: validModuleId, permissions: validated });
    this.#modules.set(validModuleId, info);
    this.audit.record({
      type: "module",
      actor: "system",
      action: "module.registered",
      resource: validModuleId,
      success: true,
      message: `Module registered: ${validModuleId}`,
      details: { permissions: validated },
    });
    return info;
  }

  unregisterModule(moduleId: string): boolean {
    if (typeof moduleId !== "string" || !this.#modules.delete(moduleId)) return false;
    this.audit.record({
      type: "module",
      actor: "system",
      action: "module.unregistered",
      resource: moduleId,
      success: true,
      message: `Module unregistered: ${moduleId}`,
    });
    return true;
  }

  getModule(moduleId: string): ModulePermissionInfo | undefined {
    return typeof moduleId === "string" ? this.#modules.get(moduleId) : undefined;
  }

  listModules(): ModulePermissionInfo[] {
    return [...this.#modules.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId));
  }

  hasModulePermission(moduleId: string, permission: string): boolean {
    const validPermission = validatePermission(permission);
    const info = this.#modules.get(moduleId);
    if (info === undefined) return false;
    return info.permissions.some((granted) => permissionMatches(granted, validPermission));
  }

  authorizeModule(moduleId: string, permission: string, options: { resource?: string; operation?: string } = {}): void {
    const validModuleId = validateModuleId(moduleId);
    const validPermission = validatePermission(permission);
    const action = options.operation ?? "authorization.check";
    const actor = `module:${validModuleId}`;
    const info = this.#modules.get(validModuleId);
    const allowed = info !== undefined && info.permissions.some((granted) => permissionMatches(granted, validPermission));
    if (!allowed) {
      this.audit.record({
        type: "module",
        severity: "warning",
        actor,
        action: "module.authorization.denied",
        ...(options.resource === undefined ? {} : { resource: options.resource }),
        success: false,
        message: `Module permission denied: ${validPermission}`,
        details: {
          moduleId: validModuleId,
          permission: validPermission,
          operation: action,
          reason: info === undefined ? "not registered" : "permission not granted",
        },
      });
      throw new NexusError("SEC_MODULE_DENIED", `Module ${validModuleId} is not allowed to perform "${validPermission}"`, {
        details: {
          moduleId: validModuleId,
          permission: validPermission,
          operation: action,
          ...(options.resource === undefined ? {} : { resource: options.resource }),
          reason: info === undefined ? "not registered" : "permission not granted",
        },
      });
    }
    this.audit.record({
      type: "module",
      actor,
      action: "module.authorization.granted",
      ...(options.resource === undefined ? {} : { resource: options.resource }),
      success: true,
      message: `Module permission granted: ${validPermission}`,
      details: { moduleId: validModuleId, permission: validPermission, operation: action },
    });
  }

  // ------------------------------------------------------------- confirmations

  requestConfirmation(input: ConfirmationRequestInput): ConfirmationRequest {
    const request = this.confirmations.request(input);
    this.audit.record({
      type: "confirmation",
      actor: request.requestedBy,
      action: "confirmation.requested",
      resource: request.id,
      success: true,
      message: `Confirmation requested for ${request.operation}`,
      details: { operation: request.operation, ...(request.resource === undefined ? {} : { target: request.resource }) },
    });
    return request;
  }

  approveConfirmation(confirmationId: string, approverId: string): ConfirmationRequest {
    this.authorizeUser(approverId, "system.confirm", { operation: "confirmation.approve", resource: confirmationId });
    const approved = this.confirmations.approve(confirmationId, approverId);
    this.audit.record({
      type: "confirmation",
      actor: approverId,
      action: "confirmation.approved",
      resource: approved.id,
      success: true,
      message: `Confirmation approved for ${approved.operation}`,
      details: { operation: approved.operation, requestedBy: approved.requestedBy },
    });
    return approved;
  }

  denyConfirmation(confirmationId: string, approverId: string): ConfirmationRequest {
    this.authorizeUser(approverId, "system.confirm", { operation: "confirmation.deny", resource: confirmationId });
    const denied = this.confirmations.deny(confirmationId, approverId);
    this.audit.record({
      type: "confirmation",
      severity: "warning",
      actor: approverId,
      action: "confirmation.denied",
      resource: denied.id,
      success: true,
      message: `Confirmation denied for ${denied.operation}`,
      details: { operation: denied.operation, requestedBy: denied.requestedBy },
    });
    return denied;
  }

  getConfirmation(confirmationId: string): ConfirmationRequest | undefined {
    return this.confirmations.get(confirmationId);
  }

  listConfirmations(): ConfirmationRequest[] {
    return this.confirmations.list();
  }

  // --------------------------------------------------------------- execution

  /**
   * Runs an operation only after permission and, for destructive operations,
   * explicit confirmation checks pass. Each approval is consumed by one call.
   */
  async execute<T>(request: ExecuteRequest<T>): Promise<T> {
    if (typeof request !== "object" || request === null) throw invalidOption("execute request must be an object", { field: "request" });
    validateFunction(request.action, "action");
    const permission = validatePermission(request.permission);
    const operation = validateText(request.operation, "operation", 128);
    if (request.resource !== undefined && typeof request.resource !== "string") {
      throw invalidOption("resource must be a string", { field: "resource" });
    }
    if (request.destructive !== undefined && typeof request.destructive !== "boolean") {
      throw invalidOption("destructive must be a boolean", { field: "destructive" });
    }
    if (request.confirmationId !== undefined && (typeof request.confirmationId !== "string" || request.confirmationId.length === 0)) {
      throw invalidOption("confirmationId must be a non-empty string", { field: "confirmationId" });
    }
    const hasToken = request.sessionToken !== undefined;
    const hasModule = request.moduleId !== undefined;
    if (hasToken === hasModule) {
      throw invalidOption("Exactly one of sessionToken and moduleId is required", { field: "sessionToken" });
    }

    let actor: string;
    if (hasToken) {
      const session = this.authenticate(request.sessionToken as string);
      actor = session.userId;
      this.authorizeUser(session.userId, permission, {
        operation,
        ...(request.resource === undefined ? {} : { resource: request.resource }),
      });
    } else {
      const moduleId = validateModuleId(request.moduleId);
      actor = `module:${moduleId}`;
      this.authorizeModule(moduleId, permission, {
        operation,
        ...(request.resource === undefined ? {} : { resource: request.resource }),
      });
    }

    if (request.destructive === true) {
      if (request.confirmationId === undefined) {
        this.audit.record({
          type: "confirmation",
          severity: "warning",
          actor,
          action: "confirmation.missing",
          ...(request.resource === undefined ? {} : { resource: request.resource }),
          success: false,
          message: `Explicit confirmation required for ${operation}`,
          details: { operation, permission },
        });
        throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Operation "${operation}" requires explicit user confirmation`, {
          details: { operation, permission, ...(request.resource === undefined ? {} : { resource: request.resource }) },
        });
      }
      try {
        this.confirmations.consume(request.confirmationId, {
          operation,
          actor,
          ...(request.resource === undefined ? {} : { resource: request.resource }),
        });
      } catch (error) {
        this.audit.record({
          type: "confirmation",
          severity: "warning",
          actor,
          action: "confirmation.rejected",
          resource: request.confirmationId,
          success: false,
          message: `Confirmation rejected for ${operation}`,
          details: { operation, reason: toError(error).message },
        });
        throw error;
      }
      this.audit.record({
        type: "confirmation",
        actor,
        action: "confirmation.consumed",
        resource: request.confirmationId,
        success: true,
        message: `Confirmation used for ${operation}`,
        details: { operation },
      });
    }

    try {
      const result = await request.action();
      this.audit.record({
        type: "authorization",
        actor,
        action: "operation.completed",
        ...(request.resource === undefined ? {} : { resource: request.resource }),
        success: true,
        message: `Operation completed: ${operation}`,
        details: { operation, permission },
      });
      return result;
    } catch (error) {
      const cause = toError(error);
      this.audit.record({
        type: "authorization",
        severity: "critical",
        actor,
        action: "operation.failed",
        ...(request.resource === undefined ? {} : { resource: request.resource }),
        success: false,
        message: `Operation failed: ${operation}`,
        details: {
          operation,
          permission,
          errorName: cause.name,
          errorMessage: cause.message,
          ...(error instanceof NexusError ? { errorCode: error.code } : {}),
        },
      });
      throw error;
    }
  }

  // ------------------------------------------------------------------ audit

  listEvents(query?: AuditQuery): SecurityEvent[] {
    return this.audit.list(query);
  }

  /** Revokes all sessions and records the shutdown. Stored secrets and configuration are kept. */
  dispose(): void {
    for (const tokenHash of [...this.#sessionsByToken.keys()]) this.#sessionsByToken.delete(tokenHash);
    this.#sessionIds.clear();
    this.confirmations.purgeExpired();
    this.audit.record({
      type: "system",
      actor: "system",
      action: "security.disposed",
      success: true,
      message: "Security system shut down; all sessions revoked",
    });
    this.#logger.debug("Security manager disposed");
  }

  #authenticationFailure(reason: string, userId?: string): NexusError {
    this.audit.record({
      type: "session",
      severity: "warning",
      actor: userId ?? "unknown",
      action: "session.authenticate",
      success: false,
      message: `Authentication failed: ${reason}`,
    });
    return new NexusError("SEC_AUTHENTICATION_FAILED", "Authentication failed", { details: { reason } });
  }
}

export function createSecurityManager(options?: SecurityManagerOptions): SecurityManager {
  return new SecurityManager(options);
}
