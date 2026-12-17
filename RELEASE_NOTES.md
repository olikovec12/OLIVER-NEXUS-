# OLIVER NEXUS 2.0.0 – Release Candidate

Release candidate prepared from branch `task-96/release-candidate`.

## Version

- Product: OLIVER NEXUS
- Version: 2.0.0
- App id: com.olivernexus.desktop
- Author: OLIVER NEXUS
- License: UNLICENSED (proprietary)

## Supported platforms

- macOS (DMG, ZIP) – build scripts prepared, not verified in this environment
- Windows (NSIS) – build scripts prepared, not verified in this environment
- Linux (AppImage) – built and packaged; runtime not verified (missing libglib-2.0.so.0 in build VM)

## Build commands

- Canonical bundle: `npm --prefix apps/desktop run build:canonical`
- Desktop typecheck: `npm --prefix apps/desktop run typecheck`
- Desktop build: `npm --prefix apps/desktop run build`
- Linux package: `npm --prefix apps/desktop run electron:build`
- macOS package: `npm --prefix apps/desktop run dist:mac`
- Windows package: `npm --prefix apps/desktop run dist:win`

## Verified

- Root typecheck: PASS
- Root tests: 395/395 PASS
- Desktop typecheck: PASS
- Desktop build (Vite): PASS
- Electron builder (Linux AppImage, 2.0.0): PASS
- node --check: main.cjs, agent-plan.cjs, keychain.cjs, canonical.cjs: PASS

## Not verified (environment limits)

- Electron runtime start (missing libglib-2.0.so.0, no root)
- macOS DMG install and first run
- Windows NSIS install and first run
- OS keychain (macOS security, Linux secret-tool, Windows cmdkey/Credential Manager)
- Real AI provider connections (no test credentials)
- AppImage execution (no FUSE / libglib)

## Known issues

- Storage is JSON in the Electron main process. SQLite migration is blocked because Electron 33 ships Node 20 without node:sqlite. No data loss risk; corrupt files are backed up with a timestamp suffix.
- AI provider keys are stored in the OS keychain when available. If the keychain tool is missing, the provider stays disconnected and must be reconnected.
- System Tests run real in-process checks only; they do not execute arbitrary commands.
- No code signing or notarization is configured. macOS/Windows may show security warnings on first launch.
- The desktop preload reports version 2.0.0; older builds may report 0.1.0.
- Linux runtime requires libglib-2.0.so.0 and FUSE for AppImage.

## Security

- No API keys are logged or committed.
- Provider keys are never written to JSON storage; they go through the OS keychain abstraction.
- No plaintext fallback for secrets.
