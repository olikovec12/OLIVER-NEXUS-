# core/security/

**Status: implemented (Task 7).**

The security system of OLIVER NEXUS. It provides user accounts, roles,
permission checks for users and modules, authenticated sessions, explicit
confirmations for dangerous operations, an audit log, encrypted secret
storage, secure configuration and guarded file access. It is written in strict
TypeScript and uses only Node.js built-in modules (`node:crypto`, `node:fs`).

Import everything from the public entry point:

```ts
import { createSecurityManager, createSecurityModule } from "./index.ts";
```

Files other than `index.ts` are internal and may change.

## Files

| File | Responsibility |
| --- | --- |
| `index.ts` | Public API. |
| `types.ts` | Permission, role, user, session, audit, confirmation and execute contracts. |
| `validation.ts` | Option, id, name, permission and number validation. |
| `roles.ts` | Built-in roles, `RoleRegistry`, wildcard permission matching. |
| `users.ts` | `UserManager`: accounts and role assignments. |
| `audit.ts` | `SecurityAuditLog`: redacted security events with queries. |
| `confirmations.ts` | `ConfirmationManager`: approval requests for dangerous operations. |
| `secrets.ts` | `SecretManager`: in-memory and AES-256-GCM encrypted secret storage. |
| `secure-config.ts` | `SecureConfigStore`: configuration with secret classification and masking. |
| `files.ts` | `SafeFileGuard`: root-limited path checks, atomic writes and confirmed deletion. |
| `security-manager.ts` | `SecurityManager`: sessions, authorization, confirmations, `execute()`. |
| `module.ts` | NEXUS CORE module wrapper (`createSecurityModule`). |

## Quick start

```ts
import { createSecurityManager } from "./core/security/index.ts";

const security = createSecurityManager({
  logger,
  allowedRoots: ["/path/to/workspace"],
  sessionTtlMs: 60 * 60_000,
  confirm: async ({ operation, resource }) =>
    await askUser(`Allow ${operation} on ${resource}?`),
});

security.users.createUser({ id: "alice", name: "Alice", roles: ["user"] });
const { token } = security.createSession("alice");

// Destructive operation: needs a permission, approval and a matching confirmation.
const pending = security.requestConfirmation({
  operation: "files.delete",
  resource: "/path/to/workspace/old.txt",
  requestedBy: "alice",
  reason: "Remove obsolete file",
});
security.approveConfirmation(pending.id, "alice");

await security.execute({
  sessionToken: token,
  permission: "files.delete",
  operation: "files.delete",
  resource: "/path/to/workspace/old.txt",
  destructive: true,
  confirmationId: pending.id,
  action: async () => security.files.deleteFile("/path/to/workspace/old.txt"),
});
```

## Roles and permissions

Permissions are names such as `files.read`, `files.write`, `files.delete`,
`projects.manage`, `database.manage`, `connectors.execute`, `ai.use`,
`workflow.manage`, `workflow.run`, `cloud.manage`, `system.confirm`,
`audit.read`, `secrets.manage`, `users.manage`, `roles.manage` and
`security.manage`. A permission may also be the global wildcard `*` or a
namespace wildcard such as `files.*`.

Built-in roles (fixed, cannot be changed or deleted):

| Role | Permissions |
| --- | --- |
| `admin` | `*` |
| `operator` | `files.*`, `projects.manage`, `database.manage`, `connectors.*`, `ai.use`, `workflow.*`, `cloud.manage`, `system.confirm` |
| `user` | `files.read`, `files.write`, `files.delete`, `projects.manage`, `connectors.execute`, `ai.use`, `workflow.manage`, `workflow.run`, `cloud.manage`, `system.confirm` |
| `viewer` | `files.read` |

- Custom roles: `security.roles.createRole`, `updateRole`, `deleteRole`,
  `getRole`, `requireRole`, `listRoles`, `hasRole`, `resolvePermissions`.
- Users: `security.users.createUser`, `updateUser`, `assignRole`,
  `revokeRole`, `deleteUser`, `getUser`, `requireUser`, `listUsers`.
- Unknown roles and users throw `SEC_ROLE_NOT_FOUND` and `SEC_USER_NOT_FOUND`.
  Duplicates throw `SEC_ROLE_EXISTS` and `SEC_USER_EXISTS`.
- Users can be disabled. A disabled user cannot authenticate, holds no
  permissions and is denied by authorization checks.

## Sessions

- `security.createSession(userId, { ttlMs? })` returns
  `{ token, session }`. The 64-hex-character token is returned once; only its
  SHA-256 hash is kept in memory.
- `security.authenticate(token)` validates the token, expiry and account state
  and returns the session. Failures throw `SEC_AUTHENTICATION_FAILED` and are
  audited.
- `security.listSessions(userId?)` returns sessions without tokens.
- `security.revokeSession(sessionId)` invalidates a session.
- `security.dispose()` revokes all sessions and records a shutdown event.
  Stored secrets and configuration are kept.

## Authorization for users and modules

```ts
security.hasPermission("alice", "files.write");               // boolean
security.permissionsForUser("alice");                         // effective permissions
security.authorizeUser("alice", "files.write", { operation: "files.write", resource: "/a.txt" });
// throws SEC_PERMISSION_DENIED and writes an audit event when denied

security.registerModule("connectors.blender", ["files.read", "connectors.execute"]);
security.hasModulePermission("connectors.blender", "files.read"); // true
security.authorizeModule("connectors.blender", "files.delete");   // throws SEC_MODULE_DENIED
security.listModules();
security.unregisterModule("connectors.blender");
```

Module ids must match `/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/`.
An unregistered module is denied every permission. Module permissions are
only those registered for that module; a module never inherits user roles.

## Explicit confirmation and protected execution

Dangerous or irreversible operations must be confirmed by the user.

```ts
const pending = security.requestConfirmation({
  operation: "files.delete",
  resource: "/workspace/old.txt",
  requestedBy: "alice",
  reason: "Clean up",
  expiresInMs: 60_000,
});
security.approveConfirmation(pending.id, "alice"); // requires permission system.confirm
security.denyConfirmation(pending.id, "alice");    // optional refusal
security.getConfirmation(pending.id);
security.listConfirmations();
```

- A request starts as `pending` and is `approved`, `denied` or `expired`.
- Only a user with `system.confirm` (or a role that covers it) can approve or
  deny a request, otherwise `SEC_PERMISSION_DENIED` is thrown.
- Approvals expire after `expiresInMs` (default 5 minutes, configurable by
  `confirmationTtlMs`). Expired approvals throw `SEC_CONFIRMATION_EXPIRED`.
- Every approval is consumed by exactly one operation. A confirmation is bound
  to the operation, ressource (exact match) and requesting actor.

`security.execute(request)` is the protected entry point:

| Field | Meaning |
| --- | --- |
| `sessionToken` or `moduleId` | Exactly one is required. The actor is the session user or `module:<id>`. |
| `permission` | Permission that the actor must hold. |
| `operation` | Operation name, used in audit events and confirmation matching. |
| `resource` | Optional target path, project or record. |
| `destructive` | When `true`, an approved `confirmationId` is required. |
| `confirmationId` | Approved confirmation for this actor, operation and resource. |
| `action` | Synchronous or asynchronous function to run after the checks pass. |

The action never runs when authentication, authorization or confirmation
fails. Successes are recorded as `operation.completed`; failures are recorded
as `operation.failed` with severity `critical` and the error message (redacted),
and the original error is rethrown. A failed action still consumes its
confirmation.

## Secrets

```ts
import { SecretManager } from "./index.ts";

const secrets = new SecretManager({
  filePath: "/path/to/secrets.json",
  masterKey: process.env.NEXUS_MASTER_KEY, // never hard-code keys in source code
});
secrets.set("openai.apiKey", "sk-...", { description: "OpenAI key" });
secrets.get("openai.apiKey");   // real value
secrets.require("openai.apiKey"); // same, throws SEC_SECRET_NOT_FOUND when missing
secrets.rotate("openai.apiKey", "sk-new...");
secrets.list();                 // metadata only: name, description, timestamps
secrets.delete("openai.apiKey");
```

- Names match `/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/`; values are non-empty strings.
- Without `filePath`, secrets live in memory only.
- With `filePath`, the whole store is encrypted with AES-256-GCM using a key
  derived from `masterKey` with scrypt. A fresh salt and IV are used for every
  save. The file is written atomically with mode `0600` where supported.
- `masterKey` is required with `filePath`, never stored by the manager and
  never written to logs. A wrong key or a damaged file throws
  `SEC_SECRET_STORE_FAILED` and leaves the manager empty.
- Values, names and descriptions are never logged. `list()` returns metadata
  only.
- `security.secrets` is a `SecretManager` created by the manager (or the
  instance passed in `secrets`). Its changes are audited when the manager owns
  it.

## Secure configuration

```ts
const config = new SecureConfigStore({
  filePath: "/path/to/settings.json", // normal entries only
  secrets,                            // sensitive entries stored encrypted there
  sensitiveKeys: ["license"],         // extra fragments beyond the default list
});
config.set("app.name", "OLIVER NEXUS");
config.set("openai.apiKey", "sk-..."); // auto-detected as sensitive
config.get("openai.apiKey");           // real value (cloned)
config.getEntry("openai.apiKey");      // value is REDACTED
config.list();                         // entries with sensitive values masked
config.snapshot();                     // plain object with sensitive values masked
config.isSensitiveKey("db.password");  // true
```

- A key is sensitive when its normalized name contains a default fragment
  (`password`, `secret`, `token`, `apiKey`, `credential`, `privateKey` and
  others from the NEXUS CORE redactor) or one of `sensitiveKeys`.
  `set(key, value, { sensitive })` overrides the automatic rule.
- Sensitive entries are stored in `SecretManager` under `config.<key>` and are
  never written to the plain configuration file. Without a `SecretManager`,
  sensitive entries stay in memory only and are not persisted.
- The plain file is written atomically with mode `0600` and contains only
  normal entries and timestamps.
- Values must be JSON-serializable. `get()` and entries return copies.

## Safe file handling

`SafeFileGuard` (`security.files`, or `createSafeFileGuard`) limits file
access to approved root directories:

```ts
const guard = createSafeFileGuard({
  allowedRoots: ["/path/to/workspace"],
  confirm: async ({ operation, resource }) => await askUser(operation, resource),
});
guard.writeFileAtomic("/path/to/workspace/a.txt", "data"); // mode 0600 by default
guard.readText("/path/to/workspace/a.txt");
guard.createDirectory("/path/to/workspace/new/folder", { recursive: true });
await guard.deleteFile("/path/to/workspace/a.txt"); // asks for confirmation
```

- Paths must be absolute and lexically inside an allowed root. Relative paths,
  NUL bytes, `..` escapes and paths outside the roots throw `SEC_INSECURE_PATH`.
- Existing paths are checked with `realpath`; new paths check their nearest
  existing ancestor. Symbolic links that point outside a root are rejected.
- Writes go through a temporary file in the same directory and are renamed
  into place. Default mode is `0600`, owner-only where supported.
- `deleteFile` removes one file only (never a directory) and requires explicit
  confirmation. Without a confirm callback, or when it returns `false`, the
  delete is refused with `SEC_CONFIRMATION_REQUIRED`.
- In `SecurityManager`, file events are recorded in the audit log.

## Security events and audit log

`security.audit` is a `SecurityAuditLog`:

| Method | Description |
| --- | --- |
| `record(input)` | Adds an event and returns it. Every field is redacted before storage, logging or listeners. |
| `get(id)` | Returns one event or `undefined`. |
| `list(query?)` | Oldest first. Filters: `type`, `severity`, `actor`, `action`, `success`, `text`, `limit`, `offset`. |
| `count()` | Number of events. |

- Event types: `user`, `role`, `session`, `authorization`, `module`,
  `confirmation`, `secret`, `config`, `file`, `system`.
- Severities: `info`, `warning`, `critical`. Failed operations use `critical`.
- The log keeps up to 10 000 events in memory (`maxEntries`). Events are also
  written to the NEXUS CORE logger and, when the manager has an event bus,
  emitted as `security:event`.
- Passwords, tokens, API keys and URL credentials are redacted. Errors from
  actions are stored with their message redacted.
- Recorded events: user and role changes, session creation, authentication
  failures, revoked sessions, permission grants and denials, module
  registration and denials, confirmation requests and decisions, secret
  changes, secure configuration changes, file operations and executed
  operations.

## Integration with NEXUS CORE

```ts
const core = createCore();
core.register(createSecurityModule({
  allowedRoots: ["/path/to/workspace"],
  onReady: (security, context) => { /* ... */ },
}));
await core.start();
```

The module id is `security` (override with `id`). It uses the core logger and
event bus, records `security.initialized`, and revokes all sessions in
`shutdown()`.

## Errors

All security errors are `NexusError` instances with these codes (added to
`NexusErrorCodes`):

`SEC_INVALID_OPTION`, `SEC_USER_NOT_FOUND`, `SEC_USER_EXISTS`,
`SEC_ROLE_NOT_FOUND`, `SEC_ROLE_EXISTS`, `SEC_AUTHENTICATION_FAILED`,
`SEC_PERMISSION_DENIED`, `SEC_MODULE_DENIED`, `SEC_CONFIRMATION_REQUIRED`,
`SEC_CONFIRMATION_INVALID`, `SEC_CONFIRMATION_EXPIRED`,
`SEC_SECRET_NOT_FOUND`, `SEC_SECRET_STORE_FAILED`, `SEC_STORAGE_FAILED`,
`SEC_INSECURE_PATH`, `SEC_OPERATION_FAILED`.

## Not part of this module yet

Multi-user login with password hashing, operating system keychains, network
transport, GUI dialogs and per-connector permission prompts belong to later
tasks. Secrets are stored locally only. The GUI chooses how the user confirms
operations through the `confirm` callback.
