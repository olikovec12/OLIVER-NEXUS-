# Synchronization (Task 32)

`syncCloudFolder({ local, remote, strategy? })` makes one cloud folder and a
local store equal. It compares text files on both sides and then uploads or
downloads only what differs.

```ts
const result = await syncCloudFolder({
  local: { listFiles: () => localFiles(), writeFile: (path, content) => writeLocal(path, content) },
  remote: cloudFileManager,
  strategy: "manual", // "manual" | "local-wins" | "remote-wins"
});
// { uploaded: [...], downloaded: [...], unchanged: [...], conflicts: [] }
```

## Planning (`planSync`)

`planSync(local, remote, strategy)` is a pure function over two
`Map<string, string>` objects (relative path → text content).

| Local | Remote | Result |
| --- | --- | --- |
| file | — | upload |
| — | file | download |
| same content | same content | unchanged |
| different content | different content | `conflicts` with `manual`; upload with `local-wins`; download with `remote-wins` |

`listRemoteFiles(remote, path?)` walks the remote folder recursively and
returns a path → content map.

## Sync rules

- With `manual`, any conflict stops the sync with `CLOUD_CONFLICT` before
  anything is written. `details.conflicts` lists the paths.
- Uploads run before downloads. A failed write stops the sync with
  `CLOUD_SYNC_FAILED`. Files already written stay written.
- Paths must be relative and safe (no `..`, `.`, backslashes or leading
  slash). Bad paths throw `CLOUD_INVALID`.
- Deletions are not synchronized in this task.

## Errors

- `CLOUD_INVALID_OPTION` — bad options, strategy, local store or remote manager.
- `CLOUD_INVALID` — bad path or non-string content.
- `CLOUD_CONFLICT` — conflicting files with the `manual` strategy.
- `CLOUD_SYNC_FAILED` — scan or write failed.
