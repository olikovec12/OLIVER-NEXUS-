# modules/storage/

**Status: partly implemented. File management (Task 4) and project management (Task 5) are complete.**

Local storage, project and file management.

| Part | Status |
| --- | --- |
| `files/` | **Implemented.** Safe file and directory operations inside an approved root directory. See [`files/README.md`](files/README.md). |
| `projects/` | **Implemented.** Projects, registry, metadata, tracked files and project states. See [`projects/README.md`](projects/README.md). |
| SQLite database | Planned (Task 6). `ProjectStore` is the persistence boundary for it. |

Planned responsibilities:

- Access to the local SQLite database whose schema lives in `database/`.
- Managing projects and their files on disk.
- Preparing the ground for the later Cloud Center (synchronization with remote storage).

Rules:

- This module may depend on `shared/` and on the public interfaces of `core/` (`core/engine/`), but never on another module.
- Modules communicate through `core/communication/` when they need to talk to each other.

Public entry point: `modules/storage/index.ts`.
