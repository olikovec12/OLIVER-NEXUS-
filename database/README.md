# database/

**Status: implemented through `modules/storage/database/` (Task 6).**

Database schema, migrations and seed data for OLIVER NEXUS.

The SQLite schema and its migrations are implemented in TypeScript in
[`modules/storage/database/`](../modules/storage/database/README.md). The
engine uses the built-in Node.js `node:sqlite` module, so there is no extra
database dependency.

| Table | Purpose |
| --- | --- |
| `projects` | Projects: id, name, type, directory, status and dates. |
| `project_metadata` | JSON metadata entries per project. |
| `file_metadata` | Tracked project file metadata per project. |
| `app_config` | Application configuration key/value pairs (JSON values). |
| `operation_history` | Recorded operations with entity and JSON details. |
| `schema_migrations` | Applied migration versions and names. |

Migrations are SQL schema changes defined with `version`, `name`, `up(db)` and
`down(db)`. The initial built-in migration creates all tables and indexes.
Custom migrations can be passed to `createDatabase({ path, migrations })`.

See [`modules/storage/database/README.md`](../modules/storage/database/README.md)
for the full API, backup/restore, integrity checks and tests.
