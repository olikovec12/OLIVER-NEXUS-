# modules/storage/files/

**Status: implemented (Task 4).**

Modular file management system. All operations stay inside one approved root
directory. Uses NEXUS CORE `Logger` and `NexusError` error handling.

```ts
import { createFileManager, CONFIRM_DESTRUCTIVE } from "./index.ts";

const files = createFileManager({ rootDirectory: "/path/to/project" });

files.createFile("notes/readme.md", "# Hello", { createParents: true });
const text = files.readFile("notes/readme.md");
files.updateFile("notes/readme.md", "# Updated");
files.copyFile("notes/readme.md", "notes/copy.md");
files.moveFile("notes/copy.md", "archive/copy.md", { createParents: true });
files.renameFile("archive/copy.md", "copy.txt");
files.deleteFile("archive/copy.txt", CONFIRM_DESTRUCTIVE);

files.createDirectory("docs", { recursive: true });
files.listDirectory("docs");
files.searchDirectory(".", "readme", { recursive: true, type: "file" });
files.renameDirectory("docs", "documentation");
files.deleteDirectory("documentation", CONFIRM_DESTRUCTIVE); // empty only
```

## Public API

Export from `modules/storage/files/index.ts` (also re-exported by `modules/storage/index.ts`).

| Function | Description |
| --- | --- |
| `createFileManager(options)` | Creates a `FileManager` for `rootDirectory`. Options: `rootDirectory`, optional `logger`, optional `clock`. |
| `createFileModule(options)` | Returns a NEXUS CORE `NexusModule` (id `storage.files`) that creates a `FileManager` with the module logger and calls `onReady(manager, context)` during `initialize`. |
| `CONFIRM_DESTRUCTIVE` | Confirmation object required by destructive operations. |

### `FileManager`

File operations:

| Method | Description |
| --- | --- |
| `createFile(path, content?, options?)` | Creates a file. `content` is a string or `Uint8Array`. Refuses existing targets unless `overwrite: true`. `createParents: true` creates missing parents. |
| `readFile(path)` | Reads a UTF-8 file. |
| `readFileBytes(path)` | Reads a file as `Buffer`. |
| `updateFile(path, content)` | Replaces the content of an existing file. |
| `deleteFile(path, confirmation?)` | Deletes a file. Requires `CONFIRM_DESTRUCTIVE`. |
| `copyFile(source, destination, options?)` | Copies a file. Refuses existing destinations unless `overwrite: true`. |
| `moveFile(source, destination, options?)` | Moves a file. Refuses existing destinations unless `overwrite: true`. |
| `renameFile(path, newName, options?)` | Renames a file inside its own directory. `newName` must not contain path separators. |

Directory operations:

| Method | Description |
| --- | --- |
| `createDirectory(path, options?)` | Creates a directory. `recursive: true` creates parents. |
| `listDirectory(path = ".")` | Lists direct entries sorted by name. Symlinks are skipped. |
| `searchDirectory(path, query, options?)` | Searches entry names (string substring or `RegExp`). Options: `recursive` (default `true`), `maxResults` (default `1000`), `type` (`"file"`, `"directory"` or `"all"`). |
| `renameDirectory(path, newName)` | Renames a directory inside its parent. Refuses existing targets and the root. |
| `deleteDirectory(path, confirmation?)` | Deletes an empty directory. Requires `CONFIRM_DESTRUCTIVE`. |

Information:

| Method | Description |
| --- | --- |
| `getFileInfo(path)` | Returns `FileInfo`: `path`, `name`, `extension`, `size`, `createdAt` (when available), `modifiedAt`, `type` (`"file"` or `"directory"`). |
| `exists(path)` | Returns `true` when the path exists inside the root. |
| `rootDirectory` | Absolute path of the approved root. |

`FileInfo.extension` has no leading dot and is empty for directories and files
without an extension. Directories report size `0`. `createdAt` is `undefined`
when the platform does not provide a creation date.

## Safety

- **Path validation:** paths must be relative, contain no NUL bytes and must
  resolve inside the approved root. Absolute paths throw `FILE_INVALID_PATH`;
  paths that escape the root (`../...`) throw `FILE_OUTSIDE_ROOT`.
- **Symlinks:** existing paths are checked with `realpath`; a symlink that
  leads outside the root is rejected. New files check the nearest existing
  ancestor, so a symlinked parent cannot lead outside. Symlinks are not
  followed during search and are skipped in listings.
- **Overwrite protection:** create, copy, move, rename and directory creation
  never replace an existing file or directory unless `overwrite: true` is
  passed (not allowed for directories). Rename directory never overwrites.
- **Destructive operations:** `deleteFile` and `deleteDirectory` require
  `CONFIRM_DESTRUCTIVE` (`{ confirm: true }`), otherwise they throw
  `FILE_AUTHORIZATION_REQUIRED`.
- **Missing files and directories:** throw `FILE_NOT_FOUND`. Wrong type throws
  `FILE_NOT_A_FILE` or `FILE_NOT_A_DIRECTORY`. Deleting a non-empty directory
  throws `FILE_DIRECTORY_NOT_EMPTY`.
- **Permission errors:** Node `EACCES`/`EPERM` errors become
  `FILE_PERMISSION_DENIED`. Other file system failures become
  `FILE_OPERATION_FAILED` with the original error as `cause`.

## Error codes

`FILE_INVALID_PATH`, `FILE_OUTSIDE_ROOT`, `FILE_INVALID_OPTION`,
`FILE_NOT_FOUND`, `FILE_ALREADY_EXISTS`, `FILE_NOT_A_FILE`,
`FILE_NOT_A_DIRECTORY`, `FILE_DIRECTORY_NOT_EMPTY`,
`FILE_PERMISSION_DENIED`, `FILE_AUTHORIZATION_REQUIRED`,
`FILE_OPERATION_FAILED`.

## Not part of this module yet

Project management, SQLite persistence and the desktop interface belong to
later tasks.
