# OLIVER NEXUS

OLIVER NEXUS is a universal desktop automation platform for macOS and Windows. It connects desktop applications, AI models and automated workflows into one system that the user controls from a single desktop interface.

> **Status: Task 7 (Security System).** The project structure from Task 1, NEXUS CORE in `core/engine/`, the Module Communication System in `core/communication/`, the Security System in `core/security/`, the File Management System in `modules/storage/files/`, the Project Management System in `modules/storage/projects/` and the SQLite Database System in `modules/storage/database/` are implemented and tested. There is no GUI, AI integration, connector or Workflow Engine yet.

## NEXUS CORE at a glance

`core/engine/` provides the runtime every later module plugs into:

- **Core Manager** (`NexusCore`, `createCore`): registers modules, starts them in dependency order, stops them in reverse order and rolls back on failure.
- **Module Registry**: validates module ids, rejects duplicates, missing dependencies and dependency cycles, and prevents removing a module others depend on.
- **Core Lifecycle**: an explicit state machine (`created → starting → running → stopping → stopped`, with `failed`).
- **Event Bus**: typed in-process publish/subscribe. A failing listener never stops delivery to other listeners.
- **Configuration Manager**: typed schema, atomic loading, environment variables and freezing. Sensitive values never appear in snapshots or errors.
- **Logger**: levels, scoped child loggers and JSON-line console output, with every message and context redacted.
- **Redaction**: removes passwords, tokens, API keys, private keys and URL credentials from objects and free text.
- **Error handling**: every engine error is a `NexusError` with a stable `code`.

```ts
import { createCore, defineModule } from "./core/engine/index.ts";

const core = createCore({ name: "oliver-nexus" });

core.register(defineModule({
  id: "storage",
  async initialize({ logger }) { logger.info("storage ready"); },
}));

await core.start();
await core.stop();
```

See [`core/engine/README.md`](core/engine/README.md) for the full API.

## Module Communication System at a glance

`core/communication/` lets modules exchange messages without importing each other:

- **Communication Manager** (`CommunicationManager`, `createCommunicationManager`): participant registration, message sending, routing, request/response matching, timeouts and concurrent communication.
- **Unified Message Format**: every message has `messageId`, `senderId`, `recipientId`, `type`, `payload`, `timestamp`, `metadata` and `correlationId`.
- **Request/Response**: correlation ids, response matching, error responses, timeouts, cancellation and pending request cleanup.
- **Channel Manager**: create and delete channels, subscribe and unsubscribe, multiple subscribers and broadcasting.
- **Validation**: message fields, message types, sender and recipient existence, message structure and communication permissions.
- **Security**: participant authorization, sender identity verification, anti-spoofing checks, payload and log redaction and module isolation, using the NEXUS CORE redactor and logger.

```ts
import { createCommunicationManager } from "./core/communication/index.ts";

const comm = createCommunicationManager();
comm.registerParticipant({ id: "storage", handler: async (message) => ({ ok: true }) });
comm.registerParticipant("ai");

await comm.send("ai", { recipientId: "storage", payload: { path: "/project/a.blend" } });
const response = await comm.request("ai", { recipientId: "storage", payload: { action: "save" } });
```

See [`core/communication/README.md`](core/communication/README.md) and [`core/communication/API.md`](core/communication/API.md) for the full API.

## File Management System at a glance

`modules/storage/files/` provides safe file and directory operations:

- **File operations**: create, read, update, delete, copy, move and rename files.
- **Directory operations**: create, list, search, rename directories and delete empty directories.
- **File information**: name, extension, size, creation date when available, modification date and type.
- **Safety**: path validation, path traversal protection, symlink escape protection, overwrite protection, explicit confirmation for destructive operations, permission error mapping and one approved root directory per manager.
- **Integration**: uses the NEXUS CORE logger and `NexusError` codes, and provides `createFileModule()` for the core module lifecycle.

See [`modules/storage/files/README.md`](modules/storage/files/README.md) for the full API.

## Project Management System at a glance

`modules/storage/projects/` manages projects and their files:

- **Project creation**: unique project id, name, type, directory, creation date and metadata.
- **Project operations**: open, close, rename, update metadata, archive and restore.
- **Project registry**: register, unregister, list, find by id, search by name and detect missing project directories.
- **Project structure**: metadata, tracked files, status and last modified date.
- **Integration**: uses the File Management System, the NEXUS CORE logger and `NexusError` codes, and a `ProjectStore` boundary for SQLite persistence.

See [`modules/storage/projects/README.md`](modules/storage/projects/README.md) for the full API.

## SQLite Database System at a glance

`modules/storage/database/` provides local persistence with the built-in Node.js `node:sqlite` module (no extra dependency):

- **Database engine**: open, initialization with migrations, shutdown and consistent connection error handling.
- **Schema**: projects, project metadata, file metadata, application configuration, operation history and migration tracking.
- **Operations**: create, read, update, delete, search and transactions (with nested savepoints).
- **Migrations**: version tracking, safe transactional updates and rollback (`up` and `down` functions).
- **Reliability**: integrity checks, backup with `VACUUM INTO`, restore, transaction safety and consistent `DB_*` errors.
- **Integration**: `SqliteProjectStore` persists projects from the Project Management System, configuration is stored in `app_config`, and NEXUS CORE logging is used throughout.

See [`modules/storage/database/README.md`](modules/storage/database/README.md) for the full API.

## Security System at a glance

`core/security/` protects the platform and its operations:

- **Users and roles**: user accounts, built-in roles (`admin`, `operator`, `user`, `viewer`), custom roles, role-based permissions with namespace wildcards and account disabling.
- **Sessions and permissions**: hashed session tokens with expiry, permission checks for users and for registered modules, and authorization denials with stable error codes.
- **Explicit confirmation**: dangerous or irreversible operations need an approved, time-limited confirmation that is bound to one actor, operation and resource and consumed by one execution.
- **Protected execution**: `execute()` runs an action only after authentication, authorization and confirmation checks pass, and records the result.
- **Secrets and secure configuration**: AES-256-GCM encrypted secret storage with scrypt key derivation, automatic classification of sensitive configuration keys, masking in listings and snapshots, and atomic owner-only files.
- **Safe file handling**: file access limited to approved root directories, symlink escape protection, atomic writes and confirmed deletion.
- **Audit log**: redacted security events for users, roles, sessions, authorization, modules, confirmations, secrets, configuration, files and executed operations.

See [`core/security/README.md`](core/security/README.md) for the full API.

## Architecture

OLIVER NEXUS is built around a small central layer, NEXUS CORE, and independent modules that plug into it.

```
                 ┌───────────────────────────┐
                 │  apps/desktop (interface) │
                 └─────────────┬─────────────┘
                               │
                 ┌─────────────▼─────────────┐
                 │        NEXUS CORE         │
                 │  engine · security ·      │
                 │  communication            │
                 └─────────────┬─────────────┘
                               │ messages
      ┌─────────────┬──────────┴──┬──────────────┐
      │             │             │              │
 connectors        ai          workflow        storage
 (applications) (AI Engine) (Workflow Engine) (local data,
                                              projects, files)
```

Main parts of the planned system:

- **NEXUS CORE**: starts the platform, registers modules, enforces permissions and routes messages.
- **Application connectors**: one connector per supported application.
- **AI Engine**: provider-independent access to AI models.
- **Workflow Engine**: defines and runs automations.
- **Project and file management**: projects and their files on the local machine.
- **Cloud Center**: planned synchronization with remote storage, built on top of local storage.
- **Desktop graphical interface**: the user-facing application.

### Architectural rules

1. Modules never import each other directly. They communicate through `core/communication/`.
2. Shared contracts (types, message schemas, connector interface) live in `shared/`.
3. Dependencies point inward: `apps/` and `modules/` may depend on `core/` and `shared/`; `core/` may depend only on `shared/`; `shared/` depends on nothing in the repository.
4. Every module can be developed and tested on its own.
5. No dependency is added before it is needed.

## Directory overview

| Directory | Purpose |
| --- | --- |
| `apps/` | Runnable applications. |
| `apps/desktop/` | The desktop graphical interface for macOS and Windows. |
| `core/` | NEXUS CORE. |
| `core/engine/` | NEXUS CORE engine: lifecycle, module registry, event bus, configuration, logging and redaction. **Implemented.** |
| `core/security/` | Security system: users, roles, permissions, sessions, confirmations, audit log, encrypted secrets, secure configuration and guarded file access. **Implemented.** |
| `core/communication/` | Messaging between the core, modules and apps: Communication Manager, unified message format, request/response, channels, validation and authorization. **Implemented.** |
| `modules/` | Independent feature modules. |
| `modules/connectors/` | Application connectors. |
| `modules/ai/` | AI Engine and AI provider integrations. |
| `modules/workflow/` | Workflow Engine. |
| `modules/storage/` | Local storage, project and file management. File management (`files/`), project management (`projects/`) and the SQLite database (`database/`) are **implemented**. |
| `database/` | Database schema, migrations and seed data. The SQLite schema and migrations are implemented in `modules/storage/database/`. |
| `shared/` | Types and utilities used across the platform. |
| `tests/` | Cross-cutting automated tests. |

Each directory has its own `README.md` describing its role and current status. Directories that are reserved for later stages say so and are intentionally empty.

## Technology

- **Language:** TypeScript (strict mode)
- **Runtime:** Node.js 22 or newer (see `.nvmrc`); the database uses the built-in `node:sqlite` module
- **Package management:** npm, with workspaces prepared for `apps/*`, `core/*`, `modules/*` and `shared`
- **Testing:** built-in Node.js test runner (`node:test`)
- **Dev dependencies:** `typescript` and `@types/node` only

Database engine: SQLite through the built-in `node:sqlite` module.

Not decided yet, and deferred to the stage that needs them: desktop UI framework, AI providers and the cloud backend.

## Getting started

```
nvm use          # optional, selects Node 22
npm install
npm run check    # typecheck and tests
```

## Planned development stages

The stages below are a proposal. Each one is a separate task that starts only after the previous one is approved.

1. **Initial project structure** (done): directories, documentation, TypeScript and test tooling.
2. **NEXUS CORE** (done, this stage): Core Manager, Module Registry, lifecycle, Event Bus, configuration, logging, redaction and error handling in `core/engine/`.
3. **Module communication** (done, this stage): Communication Manager, unified message format, request/response, Channel Manager, validation, authorization, redaction and tests in `core/communication/`.
4. **Security** (done, this stage): users, roles, permissions, sessions, confirmations, audit log, encrypted secrets, secure configuration and safe file handling in `core/security/`.
5. **Local storage and database**: database schema and project and file management.
6. **Connector framework**: the connector interface and the first real connector.
7. **Workflow Engine**: workflow definition and execution.
8. **AI Engine**: AI provider interface and first integration.
9. **Desktop interface**: the graphical application.
10. **Cloud Center**: synchronization and remote features.
11. **Packaging and release**: installers and updates for macOS and Windows.

## How the project is developed

- **Small, approved steps.** Work is split into numbered tasks. A task is finished, verified and reviewed before the next one begins.
- **Verified work.** `npm run check` must pass before a task is considered complete.
- **Documented structure.** Every directory keeps a `README.md` that states its purpose and status.
- **Real implementations only.** No placeholder connectors or fake integrations; a feature is added when it can actually work.
- **Existing work is preserved.** Changes build on what is already in the repository rather than replacing it.
