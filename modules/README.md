# modules/

Independent feature modules plugged into NEXUS CORE.

| Directory | Responsibility |
| --- | --- |
| `connectors/` | One connector per supported application. |
| `ai/` | AI Engine and AI provider integrations. |
| `workflow/` | Workflow Engine for defining and running automations. |
| `storage/` | Local storage, project and file management. |

Rules:

- A module may depend on `shared/` and on the public interfaces of `core/`.
- A module must not import another module directly. Modules communicate through `core/communication/`.
- Each module is developed and tested on its own.
