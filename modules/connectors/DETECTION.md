# Application detection (Task 11)

`ApplicationDetector` finds installed desktop applications on macOS, Windows
and Linux by checking platform-specific candidate paths and executables on
`PATH`. It also reads the application version with an optional command.

```ts
import { createApplicationDetector } from "./index.ts";

const detector = createApplicationDetector({ logger });
const blender = detector.detect("blender");
// { applicationId: "blender", name: "Blender", installed: true, path: "...", version: "4.2.1", checkedPaths, detectedAt }
detector.detectAll();
detector.isInstalled("blender");
```

## Built-in definitions

- `blender`: Blender application paths on macOS and Windows and `blender`
  command or common Linux paths.
- `unreal-engine`: Unreal Engine editor paths on macOS, Windows and Linux.
- `github-desktop`: GitHub Desktop application paths and command.

Add your own with `register(definition)` and remove with `unregister(id)`:

```ts
detector.register({
  id: "my-app",
  name: "My App",
  commands: ["myapp"],
  paths: { linux: ["/opt/my-app/bin"], darwin: ["/Applications/My App.app"], win32: ["%LOCALAPPDATA%\\MyApp\\myapp.exe"] },
  versionArgs: ["--version"],
});
```

## Rules

- Ids match `/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/`.
- `~` in candidate paths expands to the home directory. `%NAME%` expands to
  environment variables.
- On Windows, `PATHEXT` extensions are tried for command lookups.
- The first existing path wins; when nothing exists the result has
  `installed: false`, no `path` and the list of `checkedPaths`.
- Version output is read with `execFileSync` without a shell and a 5 second
  timeout. A failed version command is logged and does not fail detection.
- Options allow injecting `platform`, `env`, `homeDir`, `pathExists`,
  `runCommand`, `clock` and `definitions`, which keeps tests deterministic.

## Error codes

`APP_INVALID_OPTION`, `APP_INVALID`, `APP_NOT_FOUND`, `APP_DETECTION_FAILED`.
