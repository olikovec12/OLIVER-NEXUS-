import { execFileSync } from "node:child_process";
import { isNexusError, Logger, NexusError } from "../../core/engine/index.ts";
import type { SupportedPlatform } from "./detection.ts";

const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

/** One install or uninstall command for an application on one platform. */
export interface ApplicationCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** How one application is installed and removed. */
export interface ApplicationInstallDefinition {
  readonly id: string;
  readonly name: string;
  readonly install: Partial<Record<SupportedPlatform, ApplicationCommand>>;
  readonly uninstall?: Partial<Record<SupportedPlatform, ApplicationCommand>>;
}

export interface ApplicationInstallerOptions {
  readonly platform?: SupportedPlatform;
  readonly runner?: (command: string, args: readonly string[]) => void;
  readonly isInstalled?: (applicationId: string) => boolean;
  readonly logger?: Logger;
  readonly clock?: () => Date;
  readonly definitions?: readonly ApplicationInstallDefinition[];
}

export interface ApplicationInstallOptions {
  /** Installing changes the system: must be true to run the installer. */
  readonly confirm: boolean;
}

export interface ApplicationInstallResult {
  readonly applicationId: string;
  readonly action: "install" | "uninstall";
  readonly command: string;
  readonly args: readonly string[];
  readonly startedAt: string;
  readonly finishedAt: string;
}

function defaultRunner(command: string, args: readonly string[]): void {
  execFileSync(command, [...args], {
    encoding: "utf8",
    timeout: 600_000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function defaultInstallDefinitions(): ApplicationInstallDefinition[] {
  return [
    {
      id: "blender",
      name: "Blender",
      install: {
        darwin: { command: "brew", args: ["install", "--cask", "blender"] },
        win32: { command: "winget", args: ["install", "--id", "BlenderFoundation.Blender", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements"] },
        linux: { command: "flatpak", args: ["install", "-y", "flathub", "org.blender.Blender"] },
      },
      uninstall: {
        darwin: { command: "brew", args: ["uninstall", "--cask", "blender"] },
        win32: { command: "winget", args: ["uninstall", "--id", "BlenderFoundation.Blender", "-e", "--silent"] },
        linux: { command: "flatpak", args: ["uninstall", "-y", "org.blender.Blender"] },
      },
    },
    {
      id: "github-desktop",
      name: "GitHub Desktop",
      install: {
        darwin: { command: "brew", args: ["install", "--cask", "github"] },
        win32: { command: "winget", args: ["install", "--id", "GitHub.GitHubDesktop", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements"] },
      },
      uninstall: {
        darwin: { command: "brew", args: ["uninstall", "--cask", "github"] },
        win32: { command: "winget", args: ["uninstall", "--id", "GitHub.GitHubDesktop", "-e", "--silent"] },
      },
    },
    {
      id: "unreal-engine",
      name: "Unreal Engine",
      install: {},
      uninstall: {},
    },
  ];
}

function validateCommand(value: unknown, field: string): ApplicationCommand {
  if (typeof value !== "object" || value === null) {
    throw new NexusError("APP_INVALID", `${field} must be an object`);
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.command !== "string" || raw.command.trim().length === 0 || raw.command.includes("\0")) {
    throw new NexusError("APP_INVALID", `${field}.command must be a non-empty string`, { details: { field } });
  }
  if (!Array.isArray(raw.args) || raw.args.some((item) => typeof item !== "string")) {
    throw new NexusError("APP_INVALID", `${field}.args must be a string array`, { details: { field } });
  }
  return Object.freeze({ command: raw.command, args: Object.freeze([...(raw.args as string[])]) });
}

function validateDefinition(value: unknown): ApplicationInstallDefinition {
  if (typeof value !== "object" || value === null) {
    throw new NexusError("APP_INVALID", "Install definition must be an object");
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) {
    throw new NexusError("APP_INVALID", "Application id is invalid", { details: { field: "id" } });
  }
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
    throw new NexusError("APP_INVALID", "Application name must be a non-empty string", { details: { field: "name" } });
  }
  const build = (source: unknown, field: string, required: boolean): Partial<Record<SupportedPlatform, ApplicationCommand>> => {
    if (source === undefined) {
      if (required) throw new NexusError("APP_INVALID", `${field} must be an object`);
      return {};
    }
    if (typeof source !== "object" || source === null || Array.isArray(source)) {
      throw new NexusError("APP_INVALID", `${field} must be an object`, { details: { field } });
    }
    const result: Partial<Record<SupportedPlatform, ApplicationCommand>> = {};
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const entry = (source as Record<string, unknown>)[platform];
      if (entry !== undefined) result[platform] = validateCommand(entry, `${field}.${platform}`);
    }
    return result;
  };
  return Object.freeze({
    id: raw.id,
    name: raw.name,
    install: Object.freeze(build(raw.install, "install", true)),
    uninstall: Object.freeze(build(raw.uninstall, "uninstall", false)),
  });
}

/** Runs real package-manager commands to install or remove desktop applications. */
export class ApplicationInstaller {
  readonly #definitions = new Map<string, ApplicationInstallDefinition>();
  readonly #platform: SupportedPlatform;
  readonly #runner: (command: string, args: readonly string[]) => void;
  readonly #isInstalled: (applicationId: string) => boolean;
  readonly #logger: Logger;
  readonly #clock: () => Date;

  constructor(options: ApplicationInstallerOptions = {}) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("APP_INVALID_OPTION", "ApplicationInstaller options must be an object");
    }
    const platform = options.platform ?? (process.platform as SupportedPlatform);
    if (platform !== "darwin" && platform !== "win32" && platform !== "linux") {
      throw new NexusError("APP_INVALID_OPTION", `Unsupported platform: ${String(platform)}`, { details: { field: "platform" } });
    }
    if (options.runner !== undefined && typeof options.runner !== "function") {
      throw new NexusError("APP_INVALID_OPTION", "runner must be a function", { details: { field: "runner" } });
    }
    if (options.isInstalled !== undefined && typeof options.isInstalled !== "function") {
      throw new NexusError("APP_INVALID_OPTION", "isInstalled must be a function", { details: { field: "isInstalled" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("APP_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.clock !== undefined && typeof options.clock !== "function") {
      throw new NexusError("APP_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    this.#platform = platform;
    this.#runner = options.runner ?? defaultRunner;
    this.#isInstalled = options.isInstalled ?? (() => false);
    this.#logger = options.logger === undefined ? new Logger({ scope: "applications" }) : options.logger.child("applications");
    this.#clock = options.clock ?? (() => new Date());
    for (const definition of options.definitions ?? defaultInstallDefinitions()) {
      this.register(definition);
    }
  }

  get platform(): SupportedPlatform {
    return this.#platform;
  }

  register(definition: ApplicationInstallDefinition): ApplicationInstallDefinition {
    const valid = validateDefinition(definition);
    if (this.#definitions.has(valid.id)) {
      throw new NexusError("APP_INVALID", `Install definition already registered: ${valid.id}`, { details: { id: valid.id } });
    }
    this.#definitions.set(valid.id, valid);
    return valid;
  }

  listDefinitions(): ApplicationInstallDefinition[] {
    return [...this.#definitions.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  getPlan(applicationId: string, action: "install" | "uninstall" = "install"): ApplicationCommand {
    const definition = this.#definitions.get(applicationId);
    if (definition === undefined) {
      throw new NexusError("APP_NOT_FOUND", `Application is not registered: ${applicationId}`, { details: { id: applicationId } });
    }
    const plan = action === "install" ? definition.install[this.#platform] : definition.uninstall?.[this.#platform];
    if (plan === undefined) {
      throw new NexusError("APP_INSTALL_FAILED", `No ${action} command for ${applicationId} on ${this.#platform}`, {
        details: { id: applicationId, platform: this.#platform, action },
      });
    }
    return plan;
  }

  install(applicationId: string, options: ApplicationInstallOptions = { confirm: false }): ApplicationInstallResult {
    const plan = this.getPlan(applicationId, "install");
    if (options?.confirm !== true) {
      throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Installing ${applicationId} needs explicit confirmation`, {
        details: { id: applicationId },
      });
    }
    if (this.#isInstalled(applicationId)) {
      throw new NexusError("APP_ALREADY_INSTALLED", `Application is already installed: ${applicationId}`, {
        details: { id: applicationId },
      });
    }
    return this.#run(applicationId, "install", plan);
  }

  uninstall(applicationId: string, options: ApplicationInstallOptions = { confirm: false }): ApplicationInstallResult {
    const plan = this.getPlan(applicationId, "uninstall");
    if (options?.confirm !== true) {
      throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Uninstalling ${applicationId} needs explicit confirmation`, {
        details: { id: applicationId },
      });
    }
    return this.#run(applicationId, "uninstall", plan);
  }

  #run(applicationId: string, action: "install" | "uninstall", plan: ApplicationCommand): ApplicationInstallResult {
    const started = this.#clock();
    try {
      this.#runner(plan.command, plan.args);
    } catch (error) {
      this.#logger.error(`Application ${action} failed: ${applicationId}`, { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("APP_INSTALL_FAILED", `Application ${action} failed: ${applicationId}`, {
        cause: error,
        details: { id: applicationId, action, command: plan.command },
      });
    }
    const finished = this.#clock();
    this.#logger.info(`Application ${action} completed: ${applicationId}`, { command: plan.command });
    return Object.freeze({
      applicationId,
      action,
      command: plan.command,
      args: plan.args,
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
    });
  }
}

export function createApplicationInstaller(options: ApplicationInstallerOptions = {}): ApplicationInstaller {
  return new ApplicationInstaller(options);
}
