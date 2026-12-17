# Release (Task 47)

Packaging uses `electron-builder`. Outputs go to `dist-electron/`.

## Scripts

- `npm run build` — Vite production bundle in `dist/`.
- `npm run electron:build` — build + package for the current platform.
- `npm run dist:mac` — macOS DMG.
- `npm run dist:win` — Windows NSIS installer.
- `npm run dist:all` — both (run on a machine that can build both).

## Before release

1. `npm run typecheck` and `npm run build` must pass.
2. Bump `version` in `package.json`.
3. Ensure `electron/main.cjs` and `preload.cjs` are included (they are, via `files`).
4. No API keys are bundled; secrets come from the OS user data dir at runtime.

## Notes

- macOS/Windows installers are produced by `electron-builder` targets `dmg` and `nsis`.
- Auto-update is not configured yet.
