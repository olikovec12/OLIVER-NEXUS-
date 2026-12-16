export { createSecurityManager, SecurityManager } from "./security-manager.ts";
export type { SecurityManagerOptions } from "./security-manager.ts";

export { createSecurityModule } from "./module.ts";
export type { SecurityModuleOptions } from "./module.ts";

export { BUILT_IN_ROLES, createRoleRegistry, permissionMatches, permissionsCover, RoleRegistry } from "./roles.ts";
export type { RoleChangeEvent, RoleRegistryOptions } from "./roles.ts";

export { UserManager } from "./users.ts";
export type { UserChangeEvent, UserManagerOptions } from "./users.ts";

export { SecurityAuditLog } from "./audit.ts";
export type { AuditLogOptions } from "./audit.ts";

export { ConfirmationManager } from "./confirmations.ts";
export type { ConfirmationManagerOptions } from "./confirmations.ts";

export { createSecretManager, SecretManager } from "./secrets.ts";
export type { SecretChangeEvent, SecretManagerOptions, SecretMetadata, SecretSetOptions } from "./secrets.ts";

export { createSecureConfigStore, SecureConfigStore } from "./secure-config.ts";
export type { SecureConfigChangeEvent, SecureConfigEntry, SecureConfigOptions, SecureConfigSetOptions } from "./secure-config.ts";

export { createSafeFileGuard, SafeFileGuard } from "./files.ts";
export type { FileConfirmFunction, FileConfirmationPrompt, SafeFileGuardEvent, SafeFileGuardOptions } from "./files.ts";

export {
  PERMISSION_PATTERN,
  SECURITY_EVENT_TYPES,
  SECURITY_ID_PATTERN,
  SECURITY_SEVERITIES,
} from "./types.ts";
export type {
  AuditQuery,
  ConfirmationRequest,
  ConfirmationRequestInput,
  ConfirmationStatus,
  CreatedSession,
  CreateUserInput,
  ExecuteRequest,
  ModulePermissionInfo,
  Permission,
  Role,
  RoleInput,
  SecurityEvent,
  SecurityEventInput,
  SecurityEventType,
  SecurityFailureDetails,
  SecuritySeverity,
  Session,
  UpdateUserInput,
  User,
} from "./types.ts";
