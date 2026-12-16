import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { isNexusError, Logger, NexusError } from "../../core/engine/index.ts";

const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const MANIFEST_FILE = "connector.json";
const REGISTRY_FILE = "installed.json";

/** Metadata of an installed connector package. */
export interface InstalledConnector {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly application: string;
  readonly path: string;
  readonly installedAt: string;
}

/** Manifest of a connector package on disk (`connector.json`). */
export interface ConnectorPackageManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly application: string;
  readonly description?: string;
}

export interface ConnectorInstallationOptions {
  readonly installRoot: string;
  readonly logger?: Logger;
  readonly clock?: () => Date;
}

export interface InstallOptions {
  readonly overwrite?: boolean;
}

export interface UninstallOptions {
  /** Destructive operation: must be true to remove installed files. */
  readonly confirm: boolean;
}

function fail(message: string, details?: Record<string, unknown>, cause?: unknown): NexusError {
  return new NexusError("CONN_INSTALL_FAILED", message, {
    ...(details === undefined ? {} : { details }),
    ...(cause === undefined ? {} : { cause }),
  });
}

function isInside(parent: string, child: string): boolean {
  const base = resolve(parent);
  const target = resolve(child);
  return target === base || target.startsWith(base + sep);
}

function validateManifest(value: unknown): ConnectorPackageManifest {
  if (typeof value !== "object" || value === null) throw fail("Connector package manifest must be an object");
  const manifest = value as Record<string, unknown>;
  if (typeof manifest.id !== "string" || !ID_PATTERN.test(manifest.id)) {
    throw fail("Connector package id is invalid", { field: "id" });
  }
  if (typeof manifest.version !== "string" || !VERSION_PATTERN.test(manifest.version)) {
    throw fail("Connector package version must use semantic versioning", { field: "version" });
  }
  for (const field of ["name", "application"] as const) {
    if (typeof manifest[field] !== "string" || (manifest[field] as string).trim().length === 0) {
      throw fail(`Connector package ${field} must be a non-empty string`, { field });
    }
  }
  if (manifest.description !== undefined && typeof manifest.description !== "string") {
    throw fail("Connector package description must be a string", { field: "description" });
  }
  return Object.freeze({
    id: manifest.id,
    name: manifest.name as string,
    version: manifest.version,
    application: manifest.application as string,
    ...(typeof manifest.description === "string" ? { description: manifest.description } : {}),
  });
}

/** Installs connector packages into a local folder and keeps a registry of installed versions. */
export class ConnectorInstallationManager {
  readonly #root: string;
  readonly #logger: Logger;
  readonly #clock: () => Date;
  readonly #records = new Map<string, InstalledConnector>();

  constructor(options: ConnectorInstallationOptions) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("CONN_INVALID_OPTION", "ConnectorInstallationManager options must be an object");
    }
    if (typeof options.installRoot !== "string" || options.installRoot.length === 0 || options.installRoot.includes("\0")) {
      throw new NexusError("CONN_INVALID_OPTION", "installRoot must be a non-empty path string", { details: { field: "installRoot" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("CONN_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.clock !== undefined && typeof options.clock !== "function") {
      throw new NexusError("CONN_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    this.#root = resolve(options.installRoot);
    mkdirSync(this.#root, { recursive: true });
    this.#logger = options.logger === undefined ? new Logger({ scope: "connector-install" }) : options.logger.child("connector-install");
    this.#clock = options.clock ?? (() => new Date());
    this.#load();
  }

  get installRoot(): string {
    return this.#root;
  }

  list(): InstalledConnector[] {
    return [...this.#records.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id: string): InstalledConnector {
    if (typeof id !== "string" || !ID_PATTERN.test(id)) {
      throw new NexusError("CONN_INVALID_OPTION", "Connector id is invalid", { details: { field: "id" } });
    }
    const record = this.#records.get(id);
    if (record === undefined) {
      throw new NexusError("CONN_NOT_FOUND", `Connector is not installed: ${id}`, { details: { id } });
    }
    return record;
  }

  isInstalled(id: string): boolean {
    return this.#records.has(id);
  }

  installFromDirectory(sourceDirectory: string, options: InstallOptions = {}): InstalledConnector {
    if (typeof sourceDirectory !== "string" || sourceDirectory.length === 0) {
      throw new NexusError("CONN_INVALID_OPTION", "sourceDirectory must be a non-empty path string", { details: { field: "sourceDirectory" } });
    }
    const source = resolve(sourceDirectory);
    if (!existsSync(source) || !statSync(source).isDirectory()) {
      throw fail(`Connector package directory not found: ${source}`, { source });
    }
    const manifestPath = join(source, MANIFEST_FILE);
    if (!existsSync(manifestPath)) throw fail(`Connector package has no ${MANIFEST_FILE}`, { source });
    let manifest: ConnectorPackageManifest;
    try {
      manifest = validateManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
    } catch (error) {
      if (isNexusError(error)) throw error;
      throw fail("Connector package manifest is not valid JSON", { source }, error);
    }
    if (this.#records.has(manifest.id) && options.overwrite !== true) {
      throw new NexusError("CONN_DUPLICATE", `Connector is already installed: ${manifest.id}`, { details: { id: manifest.id } });
    }
    const target = join(this.#root, manifest.id);
    if (!isInside(this.#root, target)) throw fail("Connector target path escapes the install root", { id: manifest.id });
    const staging = join(this.#root, `.staging-${manifest.id}-${Date.now()}`);
    try {
      mkdirSync(staging, { recursive: true });
      cpSync(source, staging, { recursive: true, dereference: false, force: true });
      if (existsSync(target)) rmSync(target, { recursive: true, force: true });
      renameSync(staging, target);
    } catch (error) {
      if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
      if (isNexusError(error)) throw error;
      throw fail(`Connector installation failed: ${manifest.id}`, { id: manifest.id }, error);
    }
    const record: InstalledConnector = Object.freeze({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      application: manifest.application,
      path: target,
      installedAt: this.#clock().toISOString(),
    });
    this.#records.set(manifest.id, record);
    this.#save();
    this.#logger.info(`Connector installed: ${manifest.id} v${manifest.version}`);
    return record;
  }

  uninstall(id: string, options: UninstallOptions = { confirm: false }): boolean {
    const record = this.get(id);
    if (options?.confirm !== true) {
      throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Uninstalling connector ${id} needs explicit confirmation`, {
        details: { id },
      });
    }
    if (!isInside(this.#root, record.path)) throw fail("Installed connector path escapes the install root", { id });
    try {
      if (existsSync(record.path)) rmSync(record.path, { recursive: true, force: true });
    } catch (error) {
      throw fail(`Connector uninstall failed: ${id}`, { id }, error);
    }
    this.#records.delete(id);
    this.#save();
    this.#logger.info(`Connector uninstalled: ${id}`);
    return true;
  }

  #registryPath(): string {
    return join(this.#root, REGISTRY_FILE);
  }

  #load(): void {
    const file = this.#registryPath();
    if (!existsSync(file)) return;
    try {
      const data = JSON.parse(readFileSync(file, "utf8")) as unknown;
      if (typeof data !== "object" || data === null || !Array.isArray((data as { connectors?: unknown }).connectors)) {
        throw new Error("invalid registry shape");
      }
      for (const item of (data as { connectors: unknown[] }).connectors) {
        if (typeof item !== "object" || item === null) throw new Error("invalid registry entry");
        const record = item as Record<string, unknown>;
        if (typeof record.id !== "string" || !ID_PATTERN.test(record.id)) throw new Error("invalid registry id");
        if (typeof record.version !== "string" || typeof record.path !== "string") throw new Error("invalid registry record");
        if (!isInside(this.#root, record.path)) throw new Error("registry path escapes install root");
        this.#records.set(record.id, Object.freeze({
          id: record.id,
          name: String(record.name ?? record.id),
          version: record.version,
          application: String(record.application ?? ""),
          path: record.path,
          installedAt: String(record.installedAt ?? ""),
        }));
      }
    } catch (error) {
      this.#records.clear();
      throw fail("Installed connector registry is damaged", { file }, error);
    }
  }

  #save(): void {
    const file = this.#registryPath();
    const temp = `${file}.tmp-${process.pid}`;
    const payload = JSON.stringify({ version: 1, connectors: this.list() }, null, 2);
    try {
      writeFileSync(temp, payload, "utf8");
      renameSync(temp, file);
    } catch (error) {
      if (existsSync(temp)) rmSync(temp, { force: true });
      throw fail("Could not save the installed connector registry", { file }, error);
    }
  }
}

export function createConnectorInstallationManager(options: ConnectorInstallationOptions): ConnectorInstallationManager {
  return new ConnectorInstallationManager(options);
}
