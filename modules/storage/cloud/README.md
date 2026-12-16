# Cloud storage connections (Task 30)

`createCloudConnections({ connections?, env?, clock? })` keeps cloud storage
connection profiles. A profile stores only the **names** of environment
variables that hold credentials, never the secret values.

```ts
const cloud = createCloudConnections({
  connections: [
    {
      id: "nextcloud-home",
      name: "Home Nextcloud",
      provider: "webdav",
      baseUrl: "https://cloud.example.com/remote.php/dav/files/me",
      rootPath: "OLIVER-NEXUS",
      usernameEnv: "CLOUD_USERNAME",
      passwordEnv: "CLOUD_PASSWORD",
    },
  ],
});
cloud.connect("nextcloud-home"); // fails with CLOUD_AUTH_FAILED when env is empty
cloud.credentials("nextcloud-home"); // { username, password } or { token }
```

## Connection fields

- `id` — `/^[a-z0-9][a-z0-9_-]*$/`, unique.
- `name` — non-empty label.
- `provider` — provider key such as `webdav`.
- `baseUrl` — `http` or `https` URL without credentials in it.
- `rootPath` — optional relative folder. No `..`, `.`, backslashes or
  leading slash.
- `tokenEnv`, or `usernameEnv` + `passwordEnv` — upper-case environment
  variable names. At least one method is required. `usernameEnv` and
  `passwordEnv` must be given together.

## Methods

- `add(input)`, `get(id)`, `remove(id)`.
- `list({ provider?, state? })` — connections in insertion order.
- `credentials(id, env?)` — reads the configured env variables. Missing
  variables are left out of the result.
- `connect(id)` — marks the connection connected when a token or a
  username/password pair exists in env. `disconnect(id)` clears the state.
- `isConnected(id)`.

A connection starts as `disconnected`. `connect` checks credentials only. The
real network check belongs to the cloud connector (Task 16).

## Errors

- `CLOUD_INVALID_OPTION` — bad options, filter or env object.
- `CLOUD_INVALID` — bad connection fields.
- `CLOUD_DUPLICATE` — connection id already exists.
- `CLOUD_NOT_FOUND` — unknown connection id.
- `CLOUD_AUTH_FAILED` — no credentials found in env.

## Cloud file management (Task 31)

`createCloudFileManager({ transport, connectionId, rootPath? })` runs file
operations inside one cloud folder. See [`FILES.md`](FILES.md).

## Synchronization (Task 32)

`syncCloudFolder({ local, remote, strategy? })` compares local and remote
files and uploads or downloads what differs. See [`SYNC.md`](SYNC.md).
