# Blender connector (Task 13)

`createBlenderConnector()` returns a connector that talks to a real Blender
installation through `blender --background`. It uses the connector contract in
`modules/connectors/`.

```ts
import { createConnectorManager } from "../index.ts";
import { createBlenderConnector } from "./index.ts";

const connectors = createConnectorManager({ logger, security });
connectors.register(createBlenderConnector({ executable: "/Applications/Blender.app/Contents/MacOS/Blender" }));
await connectors.connect("blender");
await connectors.execute("blender", "version", null);
await connectors.execute("blender", "runScript", { script: "print(1+1)" });
await connectors.disconnect("blender");
```

## Finding Blender

1. `executable` option.
2. `BLENDER_PATH` environment variable.
3. `blender` command on `PATH` (`blender.exe` / `blender.cmd` on Windows).

The executable must exist. `connect` runs `--version` and fails with
`CONN_CONNECTION_FAILED` when Blender is missing or reports no version.

## Operations

| Operation | Input | Output | Notes |
| --- | --- | --- | --- |
| `version` | none | `{ version, output }` | Parses the version from `blender --version`. |
| `ping` | none | `{ ok, output }` | Runs Python in background mode with `--factory-startup`. |
| `runScript` | `{ script }` or `{ scriptPath }` | `{ stdout, stderr, exitCode }` | Destructive: needs confirmation when a security manager is used. Exactly one input field is required. |

`health()` runs the ping expression and returns `true` only when `stdout`
contains `NEXUS_BLENDER_OK`.

## Safety

- The process runs without a shell (`shell: false`) with a timeout (default
  120 seconds).
- Non-zero exit codes throw `CONN_EXECUTION_FAILED` with the code and a
  truncated `stderr` in details.
- Scripts run inside Blender with the user's account, only after an explicit
  confirmation of the `runScript` operation.

## Error codes

`CONN_INVALID_OPTION`, `CONN_INVALID`, `CONN_CONNECTION_FAILED`,
`CONN_EXECUTION_FAILED`, `CONN_OPERATION_UNKNOWN`.
