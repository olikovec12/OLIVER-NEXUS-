# Cloud connector (Task 16)

`createCloudConnector()` talks to real WebDAV-compatible cloud storage (for
example Nextcloud or ownCloud) with the built-in `fetch`. It lists entries,
reads metadata, downloads and uploads text files, creates folders and deletes
files.

```ts
import { createConnectorManager } from "../index.ts";
import { createCloudConnector } from "./index.ts";

const connectors = createConnectorManager({ logger, security });
connectors.register(createCloudConnector({
  baseUrl: process.env.CLOUD_BASE_URL, // for example https://cloud.example.com/remote.php/dav/files/me
  username: process.env.CLOUD_USERNAME,
  password: process.env.CLOUD_PASSWORD, // never hard-code credentials
}));
await connectors.connect("cloud");
await connectors.execute("cloud", "list", { path: "Projects" });
await connectors.execute("cloud", "uploadFile", { path: "Projects/notes.txt", content: "hello" });
await connectors.disconnect("cloud");
```

## Options

`provider` (only `"webdav"`), `baseUrl` (or `CLOUD_BASE_URL`), `token` (or
`CLOUD_TOKEN`), `username` and `password` (or `CLOUD_USERNAME`,
`CLOUD_PASSWORD`), `fetchImpl` (for tests), `timeoutMs`, `logger`.

## Operations

| Operation | Input | Result |
| --- | --- | --- |
| `ping` | none | `{ ok, status }`. |
| `list` | optional `{ path }` | Entries sorted by path: `{ path, name, isDirectory, size, lastModified }`. |
| `stat` | `{ path }` | One entry with the same fields. |
| `downloadFile` | `{ path }` | `{ path, content, size }`. |
| `uploadFile` | `{ path, content, contentType? }` | `{ path, created, status, size }`. Destructive. |
| `createFolder` | `{ path }` | `{ path, created, status }`. Destructive. |
| `delete` | `{ path }` | `{ path, deleted, status }`. Destructive. |

## Security and errors

- Credentials come from options or the `CLOUD_*` environment variables. They
  are sent only in the `Authorization` header and never logged or placed in
  errors. A token is used as a Bearer token; otherwise basic auth is used.
- Paths must be relative and stay inside the base folder. `..`, backslashes,
  absolute paths and empty segments throw `CONN_INVALID`.
- Non-2xx responses throw `CONN_EXECUTION_FAILED` with `status` and a short
  response snippet. Invalid WebDAV XML also throws `CONN_EXECUTION_FAILED`.
- `uploadFile`, `createFolder` and `delete` need confirmation when the
  connector is used through a security-enabled `ConnectorManager`.

## Error codes

`CONN_INVALID_OPTION`, `CONN_INVALID`, `CONN_CONNECTION_FAILED`,
`CONN_EXECUTION_FAILED`, `CONN_OPERATION_UNKNOWN`.
