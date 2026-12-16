# Application installation (Task 12)

`ApplicationInstaller` runs real platform package-manager commands to install
or remove desktop applications. It never uses a shell: commands and argument
lists are passed directly to `execFileSync` with a timeout.

```ts
import { createApplicationInstaller } from "./index.ts";

const installer = createApplicationInstaller({ logger });
installer.getPlan("blender");                    // { command: "brew", args: ["install", "--cask", "blender"] }
installer.install("blender", { confirm: true }); // explicit confirmation required
installer.uninstall("blender", { confirm: true });
```

## Built-in definitions

| Application | macOS | Windows | Linux |
| --- | --- | --- | --- |
| `blender` | `brew install --cask blender` | `winget install BlenderFoundation.Blender` | `flatpak install flathub org.blender.Blender` |
| `github-desktop` | `brew install --cask github` | `winget install GitHub.GitHubDesktop` | no automatic command |
| `unreal-engine` | manual (Epic Games Launcher) | manual (Epic Games Launcher) | manual |

Uninstall commands are defined for Blender and GitHub Desktop where the
package manager supports them.

## Safety rules

- `install` and `uninstall` require `{ confirm: true }`; otherwise they throw
  `SEC_CONFIRMATION_REQUIRED` and run nothing.
- Installing an application that `isInstalled` reports as present throws
  `APP_ALREADY_INSTALLED`.
- Unknown applications throw `APP_NOT_FOUND`; missing platform commands throw
  `APP_INSTALL_FAILED` without a platform hint.
- Runner failures become `APP_INSTALL_FAILED` with the original error as
  `cause`; existing `NexusError` values are rethrown.
- Use `register(definition)` for custom applications. Invalid definitions throw
  `APP_INVALID`.
- Options `platform`, `runner`, `isInstalled`, `logger`, `clock` and
  `definitions` can be injected for tests.

## Error codes

`APP_INVALID_OPTION`, `APP_INVALID`, `APP_NOT_FOUND`, `APP_ALREADY_INSTALLED`,
`APP_INSTALL_FAILED`, `APP_UNINSTALL_FAILED`, `SEC_CONFIRMATION_REQUIRED`.
