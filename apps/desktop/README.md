# apps/desktop/

Desktop graphical interface for macOS and Windows (Electron + React).

Status: Tasks 34-36. Left menu, AI chat with model selector, message list,
file attachments, stop button and progress, Workflow Studio node editor with
add/connect/move/remove nodes, Projects and Settings placeholders. The app
builds with Vite and runs under Electron.

```bash
cd apps/desktop
npm install
npm run dev        # Vite + Electron
npm run build      # production bundle in dist/
npm run typecheck  # TypeScript check
```

Rules:
- Talks to NEXUS CORE only through contracts in `shared/` and channels in
  `core/communication/`. No automation logic lives here.
- Electron main process (`electron/main.cjs`) loads the Vite build or the dev
  server. Preload exposes a minimal `window.nexus` bridge.
- Dependencies are installed locally in `apps/desktop/node_modules` and are not
  committed.
