# core/

**NEXUS CORE**, the central layer every other part of OLIVER NEXUS depends on.

| Directory | Responsibility |
| --- | --- |
| `engine/` | Lifecycle of the platform: startup, shutdown, module registration and orchestration. |
| `security/` | **Implemented (Task 7).** Users, roles, permissions, sessions, confirmations, audit log, encrypted secrets, secure configuration and guarded file access. See [`security/README.md`](security/README.md). |
| `communication/` | Messaging between the core, modules and apps. |

Dependency rule: `core/` may depend on `shared/`. It must not depend on `modules/` or `apps/`.
