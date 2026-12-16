# modules/storage/

**Status: implemented. File management (Task 4), project management (Task 5) and SQLite database (Task 6) are complete.**

Local storage, project and file management.

| Part | Status |
| --- | --- |
| `files/` | **Implemented.** Safe file and directory operations inside an approved root directory. See [`files/README.md`](files/README.md). |
| `projects/` | **Implemented.** Projects, registry, metadata, tracked files and project states. See [`projects/README.md`](projects/README.md). |
| `database/` | **Implemented.** SQLite engine, schema, migrations, CRUD, transactions, backup and restore, and SQLite project persistence. See [`database/README.md`](database/README.md). |
| `cloud/` | **Implemented.** Cloud storage connection profiles with env-based credentials (Task 30). See [`cloud/README.md`](cloud/README.md). |
| `backup.ts` | **Implemented.** Backup snapshots, restore and in-memory store (Task 33). |

Responsibilities:

- Access to the local SQLite database whose schema is documented in `database/`.
- Managing projects and their files on disk.
- Preparing the ground for the later Cloud Center (synchronization with remote storage).

Rules:

- This module may depend on `shared/` and on the public interfaces of `core/` (`core/engine/`), but never on another module.
- Modules communicate through `core/communication/` when they need to talk to each other.

Public entry point: `modules/storage/index.ts`.
