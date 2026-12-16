# apps/desktop/

**Status: reserved, intentionally empty.**

The desktop graphical interface for macOS and Windows will live here.

Rules for this directory:

- It talks to NEXUS CORE only through the contracts in `shared/` and the channels in `core/communication/`.
- It contains no automation logic of its own.
- The UI framework (for example Electron or Tauri) has not been chosen yet. That decision is deferred to the stage that builds the interface.
