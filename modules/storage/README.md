# modules/storage/

**Status: partly implemented. File management is complete (Task 4).**

Local storage, project and file management.

| Part | Status |
| --- | --- |
| `files/` | **Implemented.** Safe file and directory operations inside an approved root directory. See [`files/README.md`](files/README.md). |
| Project management | Planned (Task 5). |
| SQLite database | Planned (Task 6). |

Planned responsibilities:

- Access to the local SQLite database whose schema lives in `database/`.
- Managing projects and their files on disk.
- Preparing the ground for the later Cloud Center (synchronization with remote storage).

Rules:

- This module may depend on `shared/` and on the public interfaces of `core/` (`core/engine/`), but never on another module.
- Modules communicate through `core/communication/` when they need to talk to each other.

Public entry point: `modules/storage/index.ts`.
