# Unreal Engine connector (Task 14)

`createUnrealConnector()` talks to a real Unreal Engine installation through
`UnrealEditor-Cmd -run=pythonscript`. It uses the connector contract in
`modules/connectors/`.

```ts
import { createConnectorManager } from "../index.ts";
import { createUnrealConnector } from "./index.ts";

const connectors = createConnectorManager({ logger, security });
connectors.register(createUnrealConnector({
  executable: "C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Binaries\\Win64\\UnrealEditor-Cmd.exe",
  projectPath: "C:\\Projects\\Demo.uproject",
}));
await connectors.connect("unreal-engine");
await connectors.execute("unreal-engine", "version", null);
await connectors.execute("unreal-engine", "runScript", { script: "import unreal; print(unreal.SystemLibrary.get_engine_version())" });
await connectors.disconnect("unreal-engine");
```

## Finding Unreal

1. `executable` option.
2. `UNREAL_EDITOR_PATH` (full path) or `UNREAL_ENGINE_PATH` (engine root;
   `Engine/Binaries/<platform>/UnrealEditor-Cmd` is added).
3. `UnrealEditor-Cmd` on `PATH`.

## Operations

| Operation | Input | Output | Notes |
| --- | --- | --- | --- |
| `ping` | none | `{ ok, output }` | Runs the Python commandlet and looks for `NEXUS_UNREAL_OK`. |
| `version` | none | `{ version, output }` | Runs `unreal.SystemLibrary.get_engine_version()` and parses the version. |
| `runScript` | `{ script }` or `{ scriptPath }`, optional `projectPath` | `{ stdout, stderr, exitCode }` | Destructive: needs confirmation when a security manager is used. |

Every call adds `-unattended -nopause -nullrhi -stdout -FullStdOutLogOutput`
and the configured `.uproject` path when present.

## Safety

- The process runs without a shell (`shell: false`) with a timeout (default
  300 seconds).
- Non-zero exit codes throw `CONN_EXECUTION_FAILED` with a truncated `stderr`.
- `runScript` is destructive and needs explicit confirmation.

## Error codes

`CONN_INVALID_OPTION`, `CONN_INVALID`, `CONN_CONNECTION_FAILED`,
`CONN_EXECUTION_FAILED`, `CONN_OPERATION_UNKNOWN`.
