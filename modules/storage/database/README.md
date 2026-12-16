# modules/storage/database/

**Status: implemented (Task 6).**

SQLite database system for OLIVER NEXUS. It uses the built-in `node:sqlite`
module (`DatabaseSync`), so no new dependency is needed. It provides connection
management, schema migrations, CRUD and search, transactions, integrity
checks, backup and restore, and persistence for the Project Management System.

```ts
import { createDatabase, SqliteProjectStore } from "./index.ts";
import { createProjectManager } from "../projects/index.ts";

const db = createDatabase({ path: "/path/to/nexus.db", logger });
db.initialize(); // opens the connection and applies pending migrations

db.config.set("app.theme", "dark");
const entry = db.config.get("app.theme");

db.history.record("project.open", "project", "p1", { by: "user" });

const store = new SqliteProjectStore(db);
const projects = createProjectManager({ projectsRoot: "/path/to/projects", store });

db.backup("/path/to/backup.db");
db.restore("/path/to/backup.db");
db.close();
```

## Public API

Export from `modules/storage/database/index.ts` (also re-exported by `modules/storage/index.ts`).

| Function / class | Description |
| --- | --- |
| `createDatabase(options)` / `NexusDatabase` | Database engine. Options: `path` (file path or `":memory:"`), optional `logger`, `clock`, `migrations`. |
| `createDatabaseModule(options)` | NEXUS CORE `NexusModule` (id `storage.database`). Opens and migrates the database in `initialize`, calls `onReady(database, context)`, and closes the connection in `shutdown`. |
| `ConfigRepository` | Application configuration CRUD and search (`db.config`). |
| `OperationHistoryRepository` | Operation history CRUD and search (`db.history`). |
| `ProjectRepository` | Project, project metadata and file metadata CRUD and search. |
| `SqliteProjectStore` | `ProjectStore` implementation for the Project Management System. |
| `DEFAULT_MIGRATIONS`, `initialSchemaMigration`, `validateMigrations` | Built-in schema migration and migration validation. |

### `NexusDatabase`

| Member | Description |
| --- | --- |
| `open()` | Opens the connection, enables foreign keys and WAL (file databases). Throws `DB_ALREADY_OPEN` when open. |
| `initialize()` | Opens the connection when needed and applies pending migrations. Returns `{ appliedVersions, schemaVersion }`. |
| `close()` | Closes the connection. Throws `DB_NOT_OPEN` when closed. |
| `isOpen`, `path` | Connection state and normalized path. |
| `exec(sql)`, `run(sql, params?)`, `get(sql, params?)`, `all(sql, params?)` | Low-level SQL access with consistent error mapping. |
| `transaction(fn)` | Runs `fn(database)` in a transaction. Nested calls use savepoints. `fn` must be synchronous. |
| `migrate()` | Applies pending migrations in order and returns the applied versions. |
| `rollbackMigration(targetVersion = 0)` | Rolls back applied migrations above `targetVersion` in descending order. |
| `getAppliedMigrations()`, `getSchemaVersion()`, `getPendingMigrations()` | Migration state. |
| `checkIntegrity()` | Runs `PRAGMA integrity_check` and `PRAGMA foreign_key_check`. Returns `{ ok, messages, checkedAt }`. |
| `backup(destinationPath)` | Creates a consistent backup with `VACUUM INTO`. The destination must not exist. Returns `{ path, createdAt, size }`. |
| `restore(backupPath)` | Validates the backup, replaces the database file and reopens the connection when it was open. Works when the database is open or closed. |
| `config` | `ConfigRepository` instance. |
| `history` | `OperationHistoryRepository` instance. |

### Schema

| Table | Contents |
| --- | --- |
| `projects` | `id`, `name`, `type`, `directory`, `status`, `created_at`, `updated_at`, `last_modified_at`, `archived_at`. |
| `project_metadata` | `project_id`, `key`, `value` (JSON), `updated_at`. Deleted with the project. |
| `file_metadata` | `project_id`, `path`, `name`, `extension`, `size`, `modified_at`, `tracked_at`. Deleted with the project. |
| `app_config` | `key`, `value` (JSON), `updated_at`. |
| `operation_history` | `id`, `operation`, `entity_type`, `entity_id`, `details` (JSON), `created_at`. |
| `schema_migrations` | `version`, `name`, `applied_at`. Created and managed by the migration system. |

### Configuration (`db.config`)

| Method | Description |
| --- | --- |
| `set(key, value)` | Inserts or updates a JSON value and returns the stored entry. |
| `get(key)` / `require(key)` | Returns an entry or `undefined` / throws `DB_NOT_FOUND`. |
| `delete(key)` | Deletes an entry and returns `true` when a row was removed. |
| `list(prefix?)` | Lists entries sorted by key, optionally filtered by a key prefix. |
| `search(query)` | Case-insensitive search in keys and JSON values. |
| `count()` | Number of entries. |

### Operation history (`db.history`)

| Method | Description |
| --- | --- |
| `record(operation, entityType, entityId?, details?)` | Adds an entry and returns it. |
| `get(id)` / `require(id)` | Returns an entry or `undefined` / throws `DB_NOT_FOUND`. |
| `list(query?)` | Newest first. Filters: `operation`, `entityType`, `entityId`, `text`, `limit` (1 to 10000, default 1000), `offset`. |
| `search(text, query?)` | Shortcut for `list({ ...query, text })`. |
| `delete(id)` / `clear()` / `count()` | Delete one entry / delete all entries / count entries. |

### Projects (`ProjectRepository` and `SqliteProjectStore`)

`ProjectRepository` provides `save(project)`, `loadAll()`, `findById(id)`,
`searchByName(query, options?)`, `delete(id)` and `count()`. `save` writes the
project row, project metadata and file metadata in one transaction.

`SqliteProjectStore` implements `ProjectStore` (`loadAll`, `save`, `remove`)
for `createProjectManager({ projectsRoot, store })`. It records project saves
and removals in `operation_history` unless `recordHistory: false` is passed.
`store.repository` gives direct access to `ProjectRepository`.

## Migrations

A migration has a positive integer `version`, a `name`, an `up(db)` and a
`down(db)` function. `up` and `down` receive the database connection (`exec`,
`run`, `get`, `all`). Migrations are applied in ascending version order inside
a transaction together with the `schema_migrations` row. A failed migration
rolls back completely and throws `DB_MIGRATION_FAILED` with the version and
name in `details`. Rollback runs `down(db)` in a transaction and removes the
version row. Custom migrations can be passed with the `migrations` option;
`validateMigrations` rejects duplicate versions, non-positive versions and
missing functions.

## Reliability and errors

- **Transactions:** `transaction(fn)` uses `BEGIN IMMEDIATE` / `COMMIT` /
  `ROLLBACK`. Nested transactions use savepoints. Non-NEXUS errors become
  `DB_TRANSACTION_FAILED` with the original error as `cause`; `NexusError`
  values are rethrown unchanged.
- **Integrity:** `checkIntegrity()` reports SQLite integrity results and
  foreign key violations.
- **Backup and restore:** backups use `VACUUM INTO` and refuse existing paths.
  Restore checks backup integrity before replacing the database file and
  validates the restored database afterwards. In-memory databases do not
  support backup or restore.
- **Error codes:** `DB_INVALID_OPTION`, `DB_CONNECTION_FAILED`, `DB_NOT_OPEN`,
  `DB_ALREADY_OPEN`, `DB_QUERY_FAILED`, `DB_NOT_FOUND`, `DB_DUPLICATE`,
  `DB_INVALID_RECORD`, `DB_TRANSACTION_FAILED`, `DB_MIGRATION_FAILED`,
  `DB_INTEGRITY_FAILED`, `DB_BACKUP_FAILED`, `DB_RESTORE_FAILED`.
  SQLite UNIQUE and PRIMARY KEY errors map to `DB_DUPLICATE`; foreign key,
  CHECK and NOT NULL errors map to `DB_INVALID_RECORD`; other SQL errors map
  to `DB_QUERY_FAILED`.

## Not part of this module yet

The desktop interface, AI integrations, connectors and the Workflow Engine
belong to later tasks.
