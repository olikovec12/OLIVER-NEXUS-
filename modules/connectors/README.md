# modules/connectors/

**Status: implemented (Task 9: Connector System).**

Application connectors. Each connector lives in its own subdirectory and
implements the common connector contract from this folder. A connector talks
to one real application; no placeholder connectors are included.

```ts
import { createConnectorManager } from "./index.ts";

const connectors = createConnectorManager({ logger, events, security });
connectors.register({
  manifest: {
    id: "blender",
    name: "Blender",
    version: "1.0.0",
    application: "blender",
    operations: [{ name: "ping" }, { name: "runScript", destructive: true }],
  },
  connect: async () => { /* open the real connection */ },
  disconnect: async () => { /* close it */ },
  health: async () => true,
  execute: async (operation, input) => input,
});
await connectors.connect("blender");
const output = await connectors.execute("blender", "ping", { key: "value" });
await connectors.disconnect("blender");
```

## Public API

| Export | Description |
| --- | --- |
| `ConnectorManager` / `createConnectorManager(options)` | Registry, lifecycle, health checks and protected operation execution. Options: `logger`, `events`, `security`, `clock`, `config`. |
| `Connector`, `ConnectorManifest`, `ConnectorOperation`, `ConnectorContext` | Connector contract and metadata. |
| `ConnectorInfo`, `ConnectorExecutionResult`, `ConnectorState`, `ExecuteOptions`, `ConnectorManagerOptions` | Supporting types. |

### Manager methods

| Method | Description |
| --- | --- |
| `register(connector)` | Validates the manifest and registers the connector in state `registered`. |
| `unregister(id)` | Removes a connector that is not connected. |
| `get(id)`, `has(id)`, `list()`, `state` | Inspection. `list()` is sorted by id. |
| `connect(id)`, `disconnect(id)` | Run connector hooks and update state. Failures set state `error` and keep `lastError`. |
| `health(id)` | Calls the optional health hook; returns `false` when disconnected or when the hook fails. |
| `execute(id, operation, input, options?)` | Runs one operation of a connected connector and returns its output. |

### Rules

- Connector ids match `/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/`.
- Each connector has a unique id, name, version, application and a non-empty
  list of uniquely named operations. Invalid input throws `CONN_INVALID`.
- Duplicate ids throw `CONN_DUPLICATE`; unknown ids throw `CONN_NOT_FOUND`.
- Connecting twice, disconnecting when not connected, or unregistering a
  connected connector throws `CONN_INVALID_STATE`.
- Executing a disconnected connector throws `CONN_NOT_CONNECTED`; unknown
  operations throw `CONN_OPERATION_UNKNOWN`.
- Hook or operation failures are mapped to `CONN_CONNECTION_FAILED` or
  `CONN_EXECUTION_FAILED`; existing `NexusError` values are rethrown unchanged.
- When a `SecurityManager` is passed, every execution goes through
  `security.execute()` with permission `connectors.execute`, operation
  `connector.<id>.<operation>` and the optional `resource`. Operations marked
  `destructive: true` require an approved confirmation id; without one the call
  throws `SEC_CONFIRMATION_REQUIRED`.

### Events

Emitted on the optional event bus: `connector:registered`,
`connector:unregistered`, `connector:connected`, `connector:disconnected`,
`connector:executed`, `connector:failed`.

### Error codes

`CONN_INVALID_OPTION`, `CONN_INVALID`, `CONN_DUPLICATE`, `CONN_NOT_FOUND`,
`CONN_INVALID_STATE`, `CONN_NOT_CONNECTED`, `CONN_CONNECTION_FAILED`,
`CONN_EXECUTION_FAILED`, `CONN_OPERATION_UNKNOWN`, `CONN_KEY_NOT_FOUND`,
`CONN_INSTALL_FAILED`, `CONN_INSTALL_UNSUPPORTED`, `CONN_DETECTION_FAILED`,
`CONN_DETECTION_TIMEOUT`.

## Not part of this directory yet

Connector installation, application detection and the concrete Blender,
Unreal Engine, GitHub and cloud connectors belong to later tasks.
