# OLIVER NEXUS

OLIVER NEXUS is a universal desktop automation platform for macOS and Windows. It connects desktop applications, AI models and automated workflows into one system that the user controls from a single desktop interface.

> **Status: Task 1 (initial project structure).** Only the directory layout, documentation and tooling exist. No features are implemented yet.

## Architecture

OLIVER NEXUS is built around a small central layer, NEXUS CORE, and independent modules that plug into it.

```
                 ┌───────────────────────────┐
                 │  apps/desktop (interface) │
                 └─────────────┬─────────────┘
                               │
                 ┌─────────────▼─────────────┐
                 │        NEXUS CORE         │
                 │  engine · security ·      │
                 │  communication            │
                 └─────────────┬─────────────┘
                               │ messages
      ┌─────────────┬──────────┴──┬──────────────┐
      │             │             │              │
 connectors        ai          workflow        storage
 (applications) (AI Engine) (Workflow Engine) (local data,
                                              projects, files)
```

Main parts of the planned system:

- **NEXUS CORE**: starts the platform, registers modules, enforces permissions and routes messages.
- **Application connectors**: one connector per supported application.
- **AI Engine**: provider-independent access to AI models.
- **Workflow Engine**: defines and runs automations.
- **Project and file management**: projects and their files on the local machine.
- **Cloud Center**: planned synchronization with remote storage, built on top of local storage.
- **Desktop graphical interface**: the user-facing application.

### Architectural rules

1. Modules never import each other directly. They communicate through `core/communication/`.
2. Shared contracts (types, message schemas, connector interface) live in `shared/`.
3. Dependencies point inward: `apps/` and `modules/` may depend on `core/` and `shared/`; `core/` may depend only on `shared/`; `shared/` depends on nothing in the repository.
4. Every module can be developed and tested on its own.
5. No dependency is added before it is needed.

## Directory overview

| Directory | Purpose |
| --- | --- |
| `apps/` | Runnable applications. |
| `apps/desktop/` | The desktop graphical interface for macOS and Windows. |
| `core/` | NEXUS CORE. |
| `core/engine/` | Platform lifecycle, module registration and orchestration. |
| `core/security/` | Permissions, secret handling and trust boundaries. |
| `core/communication/` | Messaging between the core, modules and apps. |
| `modules/` | Independent feature modules. |
| `modules/connectors/` | Application connectors. |
| `modules/ai/` | AI Engine and AI provider integrations. |
| `modules/workflow/` | Workflow Engine. |
| `modules/storage/` | Local storage, project and file management. |
| `database/` | Database schema, migrations and seed data. |
| `shared/` | Types and utilities used across the platform. |
| `tests/` | Cross-cutting automated tests. |

Each directory has its own `README.md` describing its role and current status. Directories that are reserved for later stages say so and are intentionally empty.

## Technology

- **Language:** TypeScript (strict mode)
- **Runtime:** Node.js 22 or newer (see `.nvmrc`)
- **Package management:** npm, with workspaces prepared for `apps/*`, `core/*`, `modules/*` and `shared`
- **Testing:** built-in Node.js test runner (`node:test`)
- **Dev dependencies:** `typescript` and `@types/node` only

Not decided yet, and deferred to the stage that needs them: desktop UI framework, database engine, AI providers and the cloud backend.

## Getting started

```
nvm use          # optional, selects Node 22
npm install
npm run check    # typecheck and tests
```

## Planned development stages

The stages below are a proposal. Each one is a separate task that starts only after the previous one is approved.

1. **Initial project structure** (this stage): directories, documentation, TypeScript and test tooling.
2. **Shared contracts**: core types, module interface and message formats in `shared/`.
3. **NEXUS CORE**: engine, module registry and the communication layer.
4. **Security**: permission model and secret handling.
5. **Local storage and database**: database schema and project and file management.
6. **Connector framework**: the connector interface and the first real connector.
7. **Workflow Engine**: workflow definition and execution.
8. **AI Engine**: AI provider interface and first integration.
9. **Desktop interface**: the graphical application.
10. **Cloud Center**: synchronization and remote features.
11. **Packaging and release**: installers and updates for macOS and Windows.

## How the project is developed

- **Small, approved steps.** Work is split into numbered tasks. A task is finished, verified and reviewed before the next one begins.
- **Verified work.** `npm run check` must pass before a task is considered complete.
- **Documented structure.** Every directory keeps a `README.md` that states its purpose and status.
- **Real implementations only.** No placeholder connectors or fake integrations; a feature is added when it can actually work.
- **Existing work is preserved.** Changes build on what is already in the repository rather than replacing it.
