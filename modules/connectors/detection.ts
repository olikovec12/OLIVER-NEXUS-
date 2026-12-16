import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isNexusError, Logger, NexusError } from "../../core/engine/index.ts";

const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

export type SupportedPlatform = "darwin" | "win32" | "linux";

/** How to find one desktop application on disk. */
export interface ApplicationDefinition {
  readonly id: string;
  readonly name: string;
  /** Executable names searched on PATH. */
  readonly commands?: readonly string[];
  /** Candidate executable or application paths per platform. `~` is the home directory. */
  readonly paths?: Partial<Record<SupportedPlatform, readonly string[]>>;
  /** Arguments used to read the version; defaults to `["--version"]`. */
  readonly versionArgs?: readonly string[];
}

/** Result of detecting one application. */
export interface DetectedApplication {
  readonly applicationId: string;
  readonly name: string;
  readonly installed: boolean;
  readonly path?: string;
  readonly version?: string;
  readonly checkedPaths: readonly string[];
  readonly detectedAt: string;
}

export type CommandRunner = (command: string, args: readonly string[]) => string;

export interface ApplicationDetectorOptions {
  readonly platform?: SupportedPlatform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly pathExists?: (path: string) => boolean;
  readonly runCommand?: CommandRunner;
  readonly logger?: Logger;
  readonly clock?: () => Date;
  readonly definitions?: readonly ApplicationDefinition[];
}

export function defaultApplicationDefinitions(): ApplicationDefinition[] {
  return [
    {
      id: "blender",
      name: "Blender",
      commands: ["blender"],
      paths: {
        darwin: ["/Applications/Blender.app/Contents/MacOS/Blender"],
        win32: [
          "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
          "C:\\Program Files\\Blender Foundation\\Blender 4.1\\blender.exe",
          "C:\\Program Files\\Blender Foundation\\Blender 4.0\\blender.exe",
          "C:\\Program Files\\Blender Foundation\\Blender 3.6\\blender.exe",
        ],
        linux: ["/usr/bin/blender", "/snap/bin/blender", "/var/lib/flatpak/exports/bin/org.blender.Blender"],
      },
    },
    {
      id: "unreal-engine",
      name: "Unreal Engine",
      paths: {
        darwin: ["/Users/Shared/Epic Games/UE_5.4/Engine/Binaries/Mac/UnrealEditor.app"],
        win32: [
          "C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Binaries\\Win64\\UnrealEditor.exe",
          "C:\\Program Files\\Epic Games\\UE_5.3\\Engine\\Binaries\\Win64\\UnrealEditor.exe",
        ],
        linux: ["~/UnrealEngine/Engine/Binaries/Linux/UnrealEditor"],
      },
      versionArgs: ["--version"],
    },
    {
      id: "github-desktop",
      name: "GitHub Desktop",
      commands: ["github"],
      paths: {
        darwin: ["/Applications/GitHub Desktop.app"],
        win32: ["%LOCALAPPDATA%\\GitHubDesktop\\GitHubDesktop.exe"],
        linux: ["/opt/GitHub Desktop/github-desktop"],
      },
      versionArgs: ["--version"],
    },
  ];
}

function validateDefinition(value: unknown): ApplicationDefinition {
  if (typeof value !== "object" || value === null) {
    throw new NexusError("APP_INVALID", "Application definition must be an object");
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) {
    throw new NexusError("APP_INVALID", "Application id is invalid", { details: { field: "id" } });
  }
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
    throw new NexusError("APP_INVALID", "Application name must be a non-empty string", { details: { field: "name" } });
  }
  if (raw.commands !== undefined) {
    const commands = raw.commands;
    if (!Array.isArray(commands) || commands.some((item) => typeof item !== "string" || item.length === 0)) {
      throw new NexusError("APP_INVALID", "Application commands must be non-empty strings", { details: { field: "commands" } });
    }
  }
  if (raw.paths !== undefined && (typeof raw.paths !== "object" || raw.paths === null || Array.isArray(raw.paths))) {
    throw new NexusError("APP_INVALID", "Application paths must be an object", { details: { field: "paths" } });
  }
  const paths: Partial<Record<SupportedPlatform, string[]>> = {};
  for (const key of ["darwin", "win32", "linux"] as const) {
    const list = (raw.paths as Record<string, unknown> | undefined)?.[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string" || item.length === 0)) {
      throw new NexusError("APP_INVALID", `Application ${key} paths must be non-empty strings`, { details: { field: "paths" } });
    }
    paths[key] = [...list];
  }
  if (raw.versionArgs !== undefined) {
    const versionArgs = raw.versionArgs;
    if (!Array.isArray(versionArgs) || versionArgs.some((item) => typeof item !== "string")) {
      throw new NexusError("APP_INVALID", "Application versionArgs must be strings", { details: { field: "versionArgs" } });
    }
  }
  const commands = (raw.commands as readonly string[] | undefined) ?? [];
  const versionArgs = (raw.versionArgs as readonly string[] | undefined) ?? ["--version"];
  return Object.freeze({
    id: raw.id,
    name: raw.name,
    ...(commands.length === 0 ? {} : { commands: Object.freeze([...commands]) as readonly string[] }),
    paths: Object.freeze(paths),
    versionArgs: Object.freeze([...versionArgs]) as readonly string[],
  });
}

function defaultRun(command: string, args: readonly string[]): string {
  return execFileSync(command, [...args], {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Detects installed desktop applications from known paths and PATH commands. */
export class ApplicationDetector {
  readonly #definitions = new Map<string, ApplicationDefinition>();
  readonly #platform: SupportedPlatform;
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #home: string;
  readonly #exists: (path: string) => boolean;
  readonly #runner: CommandRunner;
  readonly #logger: Logger;
  readonly #clock: () => Date;

  constructor(options: ApplicationDetectorOptions = {}) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("APP_INVALID_OPTION", "ApplicationDetector options must be an object");
    }
    const platform = options.platform ?? (process.platform as SupportedPlatform);
    if (platform !== "darwin" && platform !== "win32" && platform !== "linux") {
      throw new NexusError("APP_INVALID_OPTION", `Unsupported platform: ${String(platform)}`, { details: { field: "platform" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("APP_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.clock !== undefined && typeof options.clock !== "function") {
      throw new NexusError("APP_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    if (options.pathExists !== undefined && typeof options.pathExists !== "function") {
      throw new NexusError("APP_INVALID_OPTION", "pathExists must be a function", { details: { field: "pathExists" } });
    }
    if (options.runCommand !== undefined && typeof options.runCommand !== "function") {
      throw new NexusError("APP_INVALID_OPTION", "runCommand must be a function", { details: { field: "runCommand" } });
    }
    this.#platform = platform;
    this.#env = options.env ?? process.env;
    this.#home = options.homeDir ?? homedir();
    this.#exists = options.pathExists ?? existsSync;
    this.#runner = options.runCommand ?? defaultRun;
    this.#logger = options.logger === undefined ? new Logger({ scope: "applications" }) : options.logger.child("applications");
    this.#clock = options.clock ?? (() => new Date());
    for (const definition of options.definitions ?? defaultApplicationDefinitions()) {
      this.register(definition);
    }
  }

  get platform(): SupportedPlatform {
    return this.#platform;
  }

  register(definition: ApplicationDefinition): ApplicationDefinition {
    const valid = validateDefinition(definition);
    if (this.#definitions.has(valid.id)) {
      throw new NexusError("APP_INVALID", `Application already registered: ${valid.id}`, { details: { id: valid.id } });
    }
    this.#definitions.set(valid.id, valid);
    return valid;
  }

  unregister(id: string): boolean {
    if (!this.#definitions.has(id)) {
      throw new NexusError("APP_NOT_FOUND", `Application not registered: ${id}`, { details: { id } });
    }
    this.#definitions.delete(id);
    return true;
  }

  listDefinitions(): ApplicationDefinition[] {
    return [...this.#definitions.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  detect(id: string): DetectedApplication {
    const definition = this.#definitions.get(id);
    if (definition === undefined) {
      throw new NexusError("APP_NOT_FOUND", `Application not registered: ${id}`, { details: { id } });
    }
    const checkedPaths: string[] = [];
    let found: string | undefined;
    for (const candidate of definition.paths?.[this.#platform] ?? []) {
      const expanded = this.#expand(candidate);
      checkedPaths.push(expanded);
      if (this.#exists(expanded)) {
        found = expanded;
        break;
      }
    }
    if (found === undefined) {
      for (const command of definition.commands ?? []) {
        const located = this.#findCommand(command, checkedPaths);
        if (located !== undefined) {
          found = located;
          break;
        }
      }
    }
    if (found === undefined) {
      return Object.freeze({ applicationId: definition.id, name: definition.name, installed: false, checkedPaths, detectedAt: this.#clock().toISOString() });
    }
    const version = this.#readVersion(found, definition.versionArgs ?? ["--version"]);
    this.#logger.info(`Application detected: ${definition.id}`, { path: found, version });
    return Object.freeze({
      applicationId: definition.id,
      name: definition.name,
      installed: true,
      path: found,
      ...(version === undefined ? {} : { version }),
      checkedPaths,
      detectedAt: this.#clock().toISOString(),
    });
  }

  detectAll(): DetectedApplication[] {
    return this.listDefinitions().map((definition) => this.detect(definition.id));
  }

  isInstalled(id: string): boolean {
    return this.detect(id).installed;
  }

  #expand(candidate: string): string {
    let value = candidate;
    if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) value = this.#join(this.#home, value.slice(2));
    for (const [key, entry] of Object.entries(this.#env)) {
      if (entry === undefined) continue;
      value = value.replaceAll(`%${key}%`, entry);
    }
    return value;
  }

  #findCommand(command: string, checkedPaths: string[]): string | undefined {
    const pathValue = this.#env.PATH ?? this.#env.Path ?? "";
    const extensions = this.#platform === "win32"
      ? (this.#env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)
      : [""];
    const separator = this.#platform === "win32" ? ";" : ":";
    for (const directory of pathValue.split(separator).filter(Boolean)) {
      for (const extension of extensions) {
        const candidate = this.#join(directory, `${command}${extension}`);
        checkedPaths.push(candidate);
        if (this.#exists(candidate)) return candidate;
      }
    }
    return undefined;
  }

  #join(base: string, name: string): string {
    if (this.#platform === "win32") return `${base.replace(/[\\/]+$/, "")}\\${name}`;
    return join(base, name);
  }

  #readVersion(executable: string, args: readonly string[]): string | undefined {
    try {
      const output = this.#runner(executable, args);
      const match = /\d+\.\d+(?:\.\d+)?/.exec(output);
      return match?.[0];
    } catch (error) {
      this.#logger.warn("Could not read application version", { executable, error: isNexusError(error) ? error.code : String(error) });
      return undefined;
    }
  }
}

export function createApplicationDetector(options: ApplicationDetectorOptions = {}): ApplicationDetector {
  return new ApplicationDetector(options);
}
