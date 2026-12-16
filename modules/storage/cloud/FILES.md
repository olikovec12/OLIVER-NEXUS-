# Cloud file management (Task 31)

`createCloudFileManager({ transport, connectionId, rootPath? })` runs file
operations inside one cloud folder. Every path is relative to `rootPath`.

```ts
const files = createCloudFileManager({
  transport,                 // adapter over the cloud connector (Task 16)
  connectionId: "nextcloud-home",
  rootPath: "OLIVER-NEXUS",
});
await files.write("notes/readme.txt", "hello");
await files.list("notes");   // [{ path: "/notes/readme.txt", ... }]
await files.read("notes/readme.txt");
await files.exists("notes/readme.txt"); // true
await files.remove("notes/readme.txt");
```

## Transport

`transport` is an object with these async methods. Paths passed to it are
relative to the connection base folder and already include `rootPath`.

- `list(path)` → `CloudRemoteEntry[]`
- `stat(path)` → `CloudRemoteEntry` (throws `CLOUD_NOT_FOUND` when missing)
- `downloadFile(path)` → `{ content, size }`
- `uploadFile(path, content, { contentType? }?)` → `{ created }`
- `createFolder(path)` → `{ created }`
- `delete(path)`

The app connects this interface to the cloud connector. The storage module
does not import the connectors module.

## Methods

- `list(path = "")` — entries with paths relative to `rootPath`.
- `stat(path)`, `exists(path)`.
- `read(path)` → `{ path, content, size }`.
- `write(path, content, { contentType? }?)` → `{ path, created, size }`.
- `mkdir(path)` → `{ path, created }`.
- `remove(path)` → `{ path, deleted: true }`.

## Path rules

Paths must be relative, without backslashes, `..`, `.`, empty segments or a
leading slash. `list("")` is allowed. Bad paths throw `CLOUD_INVALID`.

## Errors

- `CLOUD_INVALID_OPTION` — bad options or bad `rootPath`.
- `CLOUD_INVALID` — bad path, bad content, bad write options or bad transport result.
- `CLOUD_NOT_FOUND` — missing remote entry (kept from the transport).
- `CLOUD_REQUEST_FAILED` — list, stat, mkdir or delete failed.
- `CLOUD_UPLOAD_FAILED` — upload failed.
- `CLOUD_DOWNLOAD_FAILED` — download failed.
