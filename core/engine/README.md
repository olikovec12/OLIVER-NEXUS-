# core/engine/

**Status: implemented (Task 2).**

The NEXUS CORE runtime. It starts and stops the platform, registers and supervises independent modules, carries events between them and provides configuration and safe logging. It has no runtime dependencies beyond Node.js and is written in strict TypeScript.

Import everything from the public entry point:

```ts
import { createCore, defineModule, ConfigManager, defineConfigSchema, Logger } from "./index.ts";
```

Files other than `index.ts` are internal and may change.

## Files

| File | Responsibility |
| --- | --- |
| `index.ts` | Public API. |
| `core-manager.ts` | `NexusCore`: registration, start, stop, rollback, status. |
| `module.ts` | `NexusModule` and `ModuleContext` contracts, `defineModule`. |
| `module-registry.ts` | Module validation, duplicates, dependencies and start order. |
| `lifecycle.ts` | Core state machine. |
| `event-bus.ts` | Typed publish/subscribe with isolated listener failures. |
| `config.ts` | Typed configuration schema and `ConfigManager`. |
| `logger.ts` | `Logger`, console and memory sinks. |
| `redaction.ts` | Removal of sensitive data from values and text. |
| `errors.ts` | `NexusError` and error codes. |

## Core Manager

```ts
const core = createCore({
  name: "oliver-nexus",   // default "nexus-core"
  logger,                 // optional Logger
  config,                 // optional ConfigManager
  hookTimeoutMs: 30_000,  // limit for each initialize/shutdown hook
});

core.register(module);    // chainable; allowed in created, stopped and failed
core.unregister("storage");
core.hasModule("storage");
core.listModules();       // ModuleInfo[] with id, version, dependencies, state
core.status();            // { name, state, modules }
await core.start();
await core.stop();
```

`start()`:

1. Moves the core to `starting`.
2. Validates the configuration (required values) and resolves the dependency order.
3. Calls each module's `initialize` in that order, with the hook timeout.
4. If any module fails, already initialized modules are shut down in reverse order, the core enters `failed` and a `MODULE_INIT_FAILED` (or `MODULE_TIMEOUT` as its cause) is thrown.
5. On success the core enters `running`.

`stop()` shuts modules down in reverse order. Every module gets a chance to stop even if another one fails; failures are collected into one `MODULE_STOP_FAILED` error and the core enters `failed`. A core in `stopped` or `failed` can be started again.

### Core events

`core.events` is an `EventBus` that also carries these built-in events:

| Event | Payload |
| --- | --- |
| `core:state` | `{ from, to }` |
| `module:registered` / `module:unregistered` | `{ id }` |
| `module:ready` / `module:stopped` | `{ id }` |
| `module:failed` | `{ id, phase: "initialize" \| "shutdown", error }` |

## Modules

```ts
const storage = defineModule({
  id: "storage",                 // lower case, optionally dotted: "connectors.blender"
  version: "0.1.0",
  dependencies: ["settings"],    // initialized before this module
  async initialize(ctx) {
    ctx.logger.info("ready");    // child logger scoped to the module id
    ctx.events.on("project:opened", (payload) => { /* ... */ });
    ctx.config.get("dataDir");
  },
  async shutdown(ctx) { /* release resources */ },
});
```

A module receives a `ModuleContext` (`moduleId`, `coreName`, `logger`, `events`, `config`) and never imports another module directly.

Module states: `registered`, `initializing`, `ready`, `stopping`, `stopped`, `failed`.

### Registry rules

- Ids must match `MODULE_ID_PATTERN` (`/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/`), otherwise `MODULE_INVALID`.
- Listing a dependency twice or an invalid dependency id throws `MODULE_INVALID`; depending on itself throws `MODULE_DEPENDENCY_CYCLE` at registration.
- Registering an existing id throws `MODULE_DUPLICATE`.
- Unregistering an unknown id throws `MODULE_NOT_FOUND`; unregistering a module others depend on throws `MODULE_HAS_DEPENDENTS`.
- At start, missing dependencies throw `MODULE_DEPENDENCY_MISSING` and cycles throw `MODULE_DEPENDENCY_CYCLE`.
- Start order is deterministic: dependencies first, otherwise registration order.

## Lifecycle

| From | Allowed next states |
| --- | --- |
| `created` | `starting` |
| `starting` | `running`, `failed` |
| `running` | `stopping` |
| `stopping` | `stopped`, `failed` |
| `stopped` | `starting` |
| `failed` | `starting` |

Any other transition, such as calling `start()` twice, throws `CORE_INVALID_STATE`.

## Event Bus

```ts
const bus = new EventBus<{ "project:opened": { id: string } }>({
  onListenerError: (error, event) => logger.error("listener failed", { error, event }),
});

const off = bus.on("project:opened", async ({ id }) => { /* ... */ });
bus.once("project:opened", handler);
const payload = await bus.waitFor("project:opened");
const { delivered, errors } = await bus.emit("project:opened", { id: "p1" });
off();
```

- Listeners run in subscription order and are awaited one by one.
- A listener that throws or rejects does not stop the other listeners and does not make `emit` reject. Each failure is returned as an `EVENT_LISTENER_FAILED` error and passed to `onListenerError`. The core logs these failures.
- Event names must match `/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/`, otherwise `EVENT_INVALID`.

## Configuration

```ts
const schema = defineConfigSchema({
  logLevel: { type: "string", default: "info" },
  port: { type: "number", default: 4000, validate: (v) => v > 0 || "must be positive" },
  apiKey: { type: "string", required: true, sensitive: true },
});

const config = new ConfigManager(schema);
config.loadFromEnv(process.env);      // NEXUS_LOG_LEVEL, NEXUS_PORT, NEXUS_API_KEY
config.load({ port: 8080 });
config.validate();
config.freeze();
config.get("port");                   // typed as number
config.snapshot();                    // { ..., apiKey: "[REDACTED]" }
```

- Field types: `string`, `number`, `boolean`, with optional `default`, `required`, `sensitive`, `env` and `validate`.
- `load` is atomic: if any value is invalid, nothing changes and `CONFIG_INVALID` lists every issue.
- Unknown keys throw `CONFIG_UNKNOWN_KEY`. Writing after `freeze()` throws `CONFIG_FROZEN`.
- `loadFromEnv` derives names as prefix plus `UPPER_SNAKE_CASE` key (default prefix `NEXUS_`) and parses numbers and booleans (`true/false`, `1/0`, `yes/no`, `on/off`); unparseable values throw `CONFIG_INVALID`.
- Sensitive values are never included in `snapshot()`, `toJSON()` or error messages.

## Logger

```ts
const logger = new Logger({ level: "info", scope: "nexus", sinks: [createConsoleSink()] });
logger.info("Connected", { url: "https://user:pass@host" }); // credentials redacted
const child = logger.child("storage");                       // scope "nexus:storage"
logger.setLevel("debug");
```

- Levels: `debug`, `info`, `warn`, `error`, plus the `silent` threshold.
- Child loggers share level and sinks with their parent.
- The message and context of every entry pass through the redactor before any sink sees them.
- `createConsoleSink()` writes one JSON line per entry (`warn` and `error` to stderr) and uses the platform line ending, so output works the same on Windows and macOS.
- `createMemorySink(limit)` keeps the most recent entries, which is useful in tests.
- A sink that throws never breaks the caller or other sinks.

## Redaction

```ts
redact({ password: "x", nested: { apiKey: "y" } });  // values become "[REDACTED]"
redactText("Authorization: Bearer abc.def");        // token removed
const custom = createRedactor({ sensitiveKeys: ["pin"], patterns: [/\d{4}-\d{4}/g], maxDepth: 8 });
```

- Keys are matched case-insensitively, ignoring `-`, `_`, `.` and spaces (`api_key`, `API-Key` and `apiKey` all match). Default keys are listed in `DEFAULT_SENSITIVE_KEYS`.
- Strings are scanned for bearer and basic tokens, JWTs, `sk-` keys, GitHub tokens, AWS access keys, PEM private keys, `key=value` secrets and credentials in URLs.
- `Error` objects (including `cause`), `Map`, `Set` and arrays are handled. Circular references become `[Circular]` and values deeper than `maxDepth` (default 10) become `[Truncated]`. The input is never modified.

## Errors

Every error thrown by the engine is a `NexusError` with `code`, optional `details` and the original `cause`. Use `isNexusError(error, "MODULE_DUPLICATE")` to check a specific code. `toError(value)` turns any thrown value into an `Error`.

Codes: `CORE_INVALID_STATE`, `MODULE_INVALID`, `MODULE_DUPLICATE`, `MODULE_NOT_FOUND`, `MODULE_DEPENDENCY_MISSING`, `MODULE_DEPENDENCY_CYCLE`, `MODULE_HAS_DEPENDENTS`, `MODULE_INIT_FAILED`, `MODULE_STOP_FAILED`, `MODULE_TIMEOUT`, `CONFIG_INVALID`, `CONFIG_UNKNOWN_KEY`, `CONFIG_FROZEN`, `EVENT_INVALID`, `EVENT_LISTENER_FAILED`, `COMM_PARTICIPANT_INVALID`, `COMM_PARTICIPANT_DUPLICATE`, `COMM_PARTICIPANT_NOT_FOUND`, `COMM_MESSAGE_INVALID`, `COMM_SENDER_UNKNOWN`, `COMM_RECIPIENT_UNKNOWN`, `COMM_UNAUTHORIZED`, `COMM_SPOOFING`, `COMM_NO_HANDLER`, `COMM_DELIVERY_FAILED`, `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_DUPLICATE`, `COMM_CHANNEL_NOT_FOUND`, `COMM_REQUEST_TIMEOUT`, `COMM_REQUEST_REJECTED`, `COMM_REQUEST_CANCELLED`, `COMM_RESPONSE_UNMATCHED`, `COMM_CORRELATION_CONFLICT`, `COMM_INVALID_OPTION`, `FILE_INVALID_PATH`, `FILE_OUTSIDE_ROOT`, `FILE_INVALID_OPTION`, `FILE_NOT_FOUND`, `FILE_ALREADY_EXISTS`, `FILE_NOT_A_FILE`, `FILE_NOT_A_DIRECTORY`, `FILE_DIRECTORY_NOT_EMPTY`, `FILE_PERMISSION_DENIED`, `FILE_AUTHORIZATION_REQUIRED`, `FILE_OPERATION_FAILED`, `PROJECT_INVALID`, `PROJECT_INVALID_OPTION`, `PROJECT_NOT_FOUND`, `PROJECT_DUPLICATE`, `PROJECT_INVALID_STATE`, `PROJECT_DIRECTORY_MISSING`, `PROJECT_DIRECTORY_EXISTS`, `DB_INVALID_OPTION`, `DB_CONNECTION_FAILED`, `DB_NOT_OPEN`, `DB_ALREADY_OPEN`, `DB_QUERY_FAILED`, `DB_NOT_FOUND`, `DB_DUPLICATE`, `DB_INVALID_RECORD`, `DB_TRANSACTION_FAILED`, `DB_MIGRATION_FAILED`, `DB_INTEGRITY_FAILED`, `DB_BACKUP_FAILED`, `DB_RESTORE_FAILED`, `SEC_INVALID_OPTION`, `SEC_USER_NOT_FOUND`, `SEC_USER_EXISTS`, `SEC_ROLE_NOT_FOUND`, `SEC_ROLE_EXISTS`, `SEC_AUTHENTICATION_FAILED`, `SEC_PERMISSION_DENIED`, `SEC_MODULE_DENIED`, `SEC_CONFIRMATION_REQUIRED`, `SEC_CONFIRMATION_INVALID`, `SEC_CONFIRMATION_EXPIRED`, `SEC_SECRET_NOT_FOUND`, `SEC_SECRET_STORE_FAILED`, `SEC_STORAGE_FAILED`, `SEC_INSECURE_PATH`, `SEC_OPERATION_FAILED`.

The `COMM_*` codes are used by the Module Communication System in `core/communication/`, the `SEC_*` codes by the Security System in `core/security/`, the `FILE_*` codes by the File Management System in `modules/storage/files/`, the `PROJECT_*` codes by the Project Management System in `modules/storage/projects/` and the `DB_*` codes by the SQLite Database System in `modules/storage/database/`. They share the same `NexusError` class.

## Not part of this module yet

Permissions (`core/security/`), cross-process transport, GUI, AI, connectors and the Workflow Engine belong to later tasks. Module-to-module messaging is implemented in `core/communication/` (Task 3).
