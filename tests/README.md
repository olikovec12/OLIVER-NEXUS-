# tests/

Automated tests that cover the whole repository.

| File | Covers |
| --- | --- |
| `structure.test.ts` | Required directories and their README files exist (Task 1). |
| `core-manager.test.ts` | Core start and stop, dependency order, rollback after a failed `initialize`, collected `shutdown` failures, hook timeouts, restart, invalid state transitions, module context and core events. |
| `module-registry.test.ts` | Registration and unregistration, id validation, duplicates, missing dependencies, cycles, protection of modules with dependents and deterministic start order. |
| `event-bus.test.ts` | Delivery order, `on` / `once` / `off` / `waitFor`, async listeners, isolated listener failures, the error handler and invalid event names. |
| `config.test.ts` | Schema defaults, typed values, custom validation, atomic `load`, unknown keys, environment variables, required values, freezing and hiding sensitive values. |
| `logger.test.ts` | Levels and thresholds, child scopes, redaction of messages and context, failing sinks, console sink streams and the memory sink limit. |
| `redaction.test.ts` | Sensitive keys, tokens and keys inside text, URL credentials, `Error`, `Map` and `Set` values, circular references, depth limit, custom options and immutability of input. |
| `communication.test.ts` | Communication Manager: participant registration and removal, message sending and routing, unified message format, validation, request/response matching, error responses, timeouts, cancellation, pending request cleanup, authorization, anti-spoofing, redaction, error handling, concurrency and participant handles. |
| `communication-requests.test.ts` | Request/response matching, error responses, timeouts, cancellation, pending cleanup, authorization, anti-spoofing, concurrency and participant handles. |
| `communication-concurrency.test.ts` | Timeouts, permissions, concurrent communication and participant handles. |
| `channels.test.ts` | Channel Manager and manager integration: channel creation and deletion, subscribe/unsubscribe, multiple subscribers and handlers, broadcasting, handler failure isolation, owner checks, channel permissions and channel validation. |
| `file-operations.test.ts` | File management: create, read, update, delete, copy, move, rename, directory create/list/search/rename/delete, file information, overwrite protection, destructive confirmation, invalid options and NEXUS CORE module integration. |
| `file-safety.test.ts` | File management safety: invalid paths, path traversal, symlink escapes, approved root validation and permission failures. |
| `projects.test.ts` | Project management: creation, ids, directories, metadata, open/close, rename, metadata updates, archive/restore, missing directories, tracked files, registry operations, store persistence and NEXUS CORE module integration. |
| `projects-registry.test.ts` | Project registry: register/unregister, list, find, name search with filters, missing directory detection and store persistence hooks. |
| `database.test.ts` | SQLite database: connection lifecycle, initialization, schema creation, configuration CRUD and search, operation history CRUD and search, error mapping and transactions with nested savepoints. |
| `database-migrations.test.ts` | SQLite database: migration apply and version tracking, new migrations on existing databases, rollback, failed migration safety, integrity checks, backup and restore. |
| `database-projects.test.ts` | SQLite database: project repository CRUD and search, project persistence through the Project Manager and `SqliteProjectStore`, missing directories, configuration persistence, operation history and NEXUS CORE module integration. |
| `security.test.ts` | Security system: built-in and custom roles, wildcard permissions, users, sessions, user and module authorization, confirmations, protected execution, redacted audit log, events and NEXUS CORE module integration. |
| `security-secrets.test.ts` | Security system: in-memory and encrypted secret storage, secure configuration, masking, safe file guard path checks and confirmed deletion. |
| `core-integration.test.ts` | Cross-system integration and regression tests: full core stack boot and shutdown order, complete project workflow through security, files, projects and SQLite, database and project consistency across restarts, communication with security and redaction, concurrent requests, option validation consistency and secret redaction across boundaries. |

Run from the repository root:

```
npm run check      # typecheck and tests
npm run typecheck  # TypeScript only
npm test           # tests only
```

Tests use the built-in Node.js test runner (`node:test`) with Node's native TypeScript support, so there is no test framework dependency. Tests never touch the network. File, project and database tests use temporary directories under the operating system temp directory and remove them afterwards. Tests do not depend on the operating system's path separator or line ending, so they run the same on Windows and macOS. Permission tests are skipped on Windows and when tests run as root.

Module-specific tests can later live next to the module they cover; `tests/` holds cross-cutting and integration tests.
