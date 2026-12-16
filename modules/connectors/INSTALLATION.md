# Connector installation (Task 10)

`ConnectorInstallationManager` installs connector packages from a local
directory into one approved install root and keeps a registry of installed
connectors in `installed.json`.

```ts
import { createConnectorInstallationManager } from "./index.ts";

const installation = createConnectorInstallationManager({ installRoot: "/path/to/connectors" });
const installed = installation.installFromDirectory("/path/to/blender-package");
installation.list();          // installed connectors, sorted by id
installation.get("blender");  // throws CONN_NOT_FOUND when missing
installation.uninstall("blender", { confirm: true });
```

## Package format

A package directory contains `connector.json`:

```json
{
  "id": "blender",
  "name": "Blender connector",
  "version": "1.0.0",
  "application": "blender",
  "description": "Optional text"
}
```

- `id` must match `/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/`.
- `version` must use semantic versioning (`1.0.0`, `2.1.0-beta.1`).
- `name` and `application` must be non-empty strings.

All package files are copied into `<installRoot>/<id>` through a staging folder
and a rename, so a failed copy never leaves a half-installed connector.
Overwrite needs `{ overwrite: true }`; duplicate installs throw `CONN_DUPLICATE`.

## Safety

- The target path must stay inside `installRoot`.
- Registry paths are checked on load; a registry entry outside the root makes
  loading fail with `CONN_INSTALL_FAILED` and the manager starts empty.
- `uninstall(id, { confirm: true })` removes the installed folder and registry
  entry. Without `confirm: true` the call throws `SEC_CONFIRMATION_REQUIRED`.
- Registry writes use a temporary file and rename.

## Error codes

`CONN_INVALID_OPTION`, `CONN_INVALID`, `CONN_NOT_FOUND`, `CONN_DUPLICATE`,
`CONN_INSTALL_FAILED`, `SEC_CONFIRMATION_REQUIRED`.
