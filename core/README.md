# core/

**NEXUS CORE**, the central layer every other part of OLIVER NEXUS depends on.

| Directory | Responsibility |
| --- | --- |
| `engine/` | Lifecycle of the platform: startup, shutdown, module registration and orchestration. |
| `security/` | Permissions, secret handling and trust boundaries between modules. |
| `communication/` | Messaging between the core, modules and apps. |

Dependency rule: `core/` may depend on `shared/`. It must not depend on `modules/` or `apps/`.
