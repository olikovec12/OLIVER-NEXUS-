# modules/storage/projects/

**Status: implemented (Task 5).**

Project Management System. Projects have a unique id, name, type, directory,
status, dates, metadata and tracked files. Project directories live under one
approved projects root. The system uses the File Management System
(`modules/storage/files/`) for disk access and NEXUS CORE logging and errors.

```ts
import { createProjectManager } from "./index.ts";

const manager = createProjectManager({ projectsRoot: "/path/to/projects" });

const project = manager.createProject({
  name: "Website",
  type: "workflow",
  metadata: { author: "Ada" },
});

manager.openProject(project.id);
manager.renameProject(project.id, "Website v2");
manager.updateProjectMetadata(project.id, { stage: "draft" });
manager.closeProject(project.id);
manager.archiveProject(project.id);
manager.restoreProject(project.id);
```

## Public API

Export from `modules/storage/projects/index.ts` (also re-exported by `modules/storage/index.ts`).

| Function | Description |
| --- | --- |
| `createProjectManager(options)` | Creates a `ProjectManager`. Options: `projectsRoot`, optional `logger`, `clock`, `idGenerator`, `registry`, `store`. |
| `createProjectRegistry(store?)` | Creates a `ProjectRegistry`, optionally backed by a `ProjectStore`. |
| `createProjectModule(options)` | Returns a NEXUS CORE `NexusModule` (id `storage.projects`) that creates a `ProjectManager` with the module logger and calls `onReady(manager, context)` during `initialize`. |
| `ProjectRegistry` | Registry of projects with optional `ProjectStore` persistence. |
| `InMemoryProjectStore` | Default in-memory `ProjectStore`. |

### `ProjectManager`

| Method | Description |
| --- | --- |
| `createProject(input)` | Creates a project (`name`, `type`, optional `id`, `directory`, `metadata`), creates its directory and registers it. The initial status is `"closed"`. |
| `openProject(id)` | Opens a closed project. Checks that the directory exists. |
| `closeProject(id)` | Closes an open project. |
| `renameProject(id, newName)` | Changes the project name. |
| `updateProject(id, updates)` | Updates `name`, `type` and/or `metadata` (metadata is merged with the existing metadata). |
| `updateProjectMetadata(id, metadata)` | Merges new metadata keys into the project metadata. |
| `archiveProject(id)` | Archives a project and records `archivedAt`. |
| `restoreProject(id)` | Restores an archived project to status `"closed"` and clears `archivedAt`. |
| `registerProject(project)` | Validates and registers an existing project record. |
| `unregisterProject(id)` | Removes a project from the registry. The project directory is kept. |
| `listProjects(options?)` | Lists projects, optionally filtered by `status` and `type`. |
| `findProject(id)` | Returns a project or `undefined`; does not throw when missing. |
| `getProject(id)` | Returns a project or throws `PROJECT_NOT_FOUND`. |
| `searchProjectsByName(query, options?)` | Case-insensitive name search with optional `status` and `type` filters. |
| `detectMissingDirectories()` | Returns projects whose directory is missing or not a directory. |
| `syncProjectFiles(id)` | Re-scans the project directory and updates the tracked file list. |
| `trackProjectFile(id, path)` | Adds or refreshes one file in the tracked file list. `path` is relative to the project directory. |
| `untrackProjectFile(id, path)` | Removes one file from the tracked file list. |
| `getProjectDirectoryPath(id)` | Absolute path of the project directory. |
| `projectsRoot` | Absolute path of the approved projects root. |
| `registry` | Registry used by the manager. |

### Project record

| Field | Description |
| --- | --- |
| `id` | Unique project id. Generated as `prj_<uuid>` by default. Custom ids must match `/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/`. |
| `name` | Project name (1 to 120 characters). |
| `type` | Project type (1 to 60 characters). |
| `directory` | Project directory relative to `projectsRoot`. Defaults to the project id. |
| `status` | `"open"`, `"closed"` or `"archived"`. |
| `createdAt`, `updatedAt`, `lastModifiedAt` | ISO 8601 dates. `lastModifiedAt` changes on every project change. |
| `archivedAt` | ISO 8601 date while the project is archived. |
| `metadata` | JSON object with project metadata (string, number, boolean, null, arrays, nested objects). |
| `files` | Tracked `ProjectFileRecord` entries: `path`, `name`, `extension`, `size`, `modifiedAt`, `trackedAt`. |

### ProjectRegistry

| Method | Description |
| --- | --- |
| `register(project)` | Adds a project. Duplicate ids throw `PROJECT_DUPLICATE`. |
| `update(project)` | Replaces an existing project record. |
| `unregister(id)` | Removes and returns a project. |
| `findById(id)` | Returns a project or `undefined`. |
| `get(id)` | Returns a project or throws `PROJECT_NOT_FOUND`. |
| `has(id)` | Checks whether an id is registered. |
| `list()` | Returns all projects sorted by `createdAt`, then `id`. |
| `searchByName(query, options?)` | Case-insensitive name search with optional `status` and `type` filters. |
| `detectMissingDirectories(check)` | Returns projects whose directory is reported as missing by `check(directory)`. |

### Persistence

`ProjectStore` is the persistence boundary for Task 6:

```ts
interface ProjectStore {
  loadAll(): Project[];
  save(project: Project): void;
  remove(id: string): void;
}
```

The registry loads projects from the store in its constructor and calls
`save`/`remove` for every change. Task 6 provides a SQLite-backed store
without changing the manager API.

## State rules

- A new project starts as `"closed"`.
- `openProject`: only from `"closed"`; the directory must exist (`PROJECT_DIRECTORY_MISSING`).
- `closeProject`: only from `"open"`.
- `archiveProject`: from `"open"` or `"closed"`; a second archive throws `PROJECT_INVALID_STATE`.
- `restoreProject`: only from `"archived"`; the result is `"closed"`.
- Invalid transitions throw `PROJECT_INVALID_STATE`.

## Project structure and files

- Project metadata is stored in the `metadata` field of the project record.
- Project status is stored in `status`; dates are stored in `createdAt`,
  `updatedAt`, `lastModifiedAt` and `archivedAt`.
- Tracked files are stored in `files`. Use `trackProjectFile`,
  `untrackProjectFile` and `syncProjectFiles` to manage them. File paths are
  relative to the project directory; the File Management System rejects paths
  that leave the approved projects root.
- `detectMissingDirectories` reports projects whose directory was removed or
  replaced by a file.

## Error codes

`PROJECT_INVALID`, `PROJECT_INVALID_OPTION`, `PROJECT_NOT_FOUND`,
`PROJECT_DUPLICATE`, `PROJECT_INVALID_STATE`, `PROJECT_DIRECTORY_MISSING`,
`PROJECT_DIRECTORY_EXISTS`. File system failures from the File Management
System keep their `FILE_*` codes.

## Not part of this module yet

SQLite persistence (Task 6) and the desktop interface belong to later tasks.
