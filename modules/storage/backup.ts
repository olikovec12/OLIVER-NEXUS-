import { NexusError, toError } from "../../core/engine/index.ts";

export interface BackupFile {
  readonly path: string;
  readonly content: string;
}

export interface BackupManifest {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly note?: string;
  readonly files: readonly BackupFile[];
  readonly size: number;
}

export interface BackupStore {
  save(manifest: BackupManifest): Promise<void> | void;
  load(id: string): Promise<BackupManifest | null>;
  list(): Promise<BackupManifest[]>;
  delete(id: string): Promise<void> | void;
}

export interface BackupSource {
  listFiles(): Promise<ReadonlyMap<string, string>>;
}

export interface BackupTarget {
  writeFile(path: string, content: string): Promise<void> | void;
}

export interface BackupManagerOptions {
  readonly store: BackupStore;
  readonly clock?: () => Date;
  readonly idPrefix?: string;
}

export interface CreateBackupOptions {
  readonly source: BackupSource;
  readonly name?: string;
  readonly note?: string;
}

export interface RestoreBackupOptions {
  readonly target: BackupTarget;
  readonly overwrite?: boolean;
}

export interface RestoreResult {
  readonly id: string;
  readonly restored: readonly string[];
}

function invalidBackup(message: string, details?: Record<string, unknown>): NexusError {
  return new NexusError("CLOUD_INVALID", message, details === undefined ? {} : { details });
}

function validatePath(path: string): string {
  if (typeof path !== "string" || path.length === 0 || path.includes("\0") || path.includes("\\") || path.startsWith("/") || path.endsWith("/")) {
    throw invalidBackup(`Invalid backup path: ${String(path)}`, { path });
  }
  const parts = path.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw invalidBackup(`Invalid backup path: ${path}`, { path });
  }
  return path;
}

function validateStore(store: unknown): BackupStore {
  if (typeof store !== "object" || store === null || Array.isArray(store)) {
    throw new NexusError("CLOUD_INVALID_OPTION", "store must be a backup store");
  }
  const value = store as Record<string, unknown>;
  if (typeof value.save !== "function" || typeof value.load !== "function" || typeof value.list !== "function" || typeof value.delete !== "function") {
    throw new NexusError("CLOUD_INVALID_OPTION", "store must have save, load, list and delete");
  }
  return store as BackupStore;
}

function toBackupFile(path: string, content: unknown): BackupFile {
  validatePath(path);
  if (typeof content !== "string") {
    throw invalidBackup(`Backup content for ${path} must be a string`, { path });
  }
  return Object.freeze({ path, content });
}

/** Keeps snapshots of a set of files in a pluggable store. */
export class BackupManagerImpl {
  readonly #store: BackupStore;
  readonly #clock: () => Date;
  readonly #idPrefix: string;
  #counter = 0;

  constructor(options: BackupManagerOptions) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Backup manager options must be an object");
    }
    this.#store = validateStore(options.store);
    if (options.clock !== undefined && typeof options.clock !== "function") {
      throw new NexusError("CLOUD_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    this.#clock = options.clock ?? (() => new Date());
    const prefix = options.idPrefix === undefined ? "backup" : options.idPrefix;
    if (typeof prefix !== "string" || prefix.trim().length === 0) {
      throw new NexusError("CLOUD_INVALID_OPTION", "idPrefix must be a non-empty string", { details: { field: "idPrefix" } });
    }
    this.#idPrefix = prefix.trim();
  }

  async create(options: CreateBackupOptions): Promise<BackupManifest> {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Create backup options must be an object");
    }
    if (typeof options.source !== "object" || options.source === null || typeof options.source.listFiles !== "function") {
      throw new NexusError("CLOUD_INVALID_OPTION", "source must have listFiles", { details: { field: "source" } });
    }
    if (options.name !== undefined && (typeof options.name !== "string" || options.name.trim().length === 0)) {
      throw new NexusError("CLOUD_INVALID", "name must be a non-empty string", { details: { field: "name" } });
    }
    if (options.note !== undefined && typeof options.note !== "string") {
      throw new NexusError("CLOUD_INVALID", "note must be a string", { details: { field: "note" } });
    }
    let filesMap: ReadonlyMap<string, string>;
    try {
      filesMap = await options.source.listFiles();
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("CLOUD_BACKUP_FAILED", `Backup scan failed: ${failure.message}`, { cause: failure });
    }
    if (!(filesMap instanceof Map)) {
      throw new NexusError("CLOUD_INVALID", "source.listFiles must return a Map");
    }
    const files: BackupFile[] = [];
    for (const [path, content] of filesMap) {
      files.push(toBackupFile(path, content));
    }
    files.sort((left, right) => left.path.localeCompare(right.path));
    this.#counter += 1;
    const manifest: BackupManifest = Object.freeze({
      id: `${this.#idPrefix}-${this.#counter}`,
      name: options.name === undefined ? `Backup ${this.#clock().toISOString()}` : options.name.trim(),
      createdAt: this.#clock().toISOString(),
      note: options.note,
      files: Object.freeze(files),
      size: files.reduce((total, file) => total + Buffer.byteLength(file.content, "utf8"), 0),
    });
    try {
      await this.#store.save(manifest);
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("CLOUD_BACKUP_FAILED", `Backup save failed: ${failure.message}`, { cause: failure });
    }
    return manifest;
  }

  async list(): Promise<BackupManifest[]> {
    try {
      const manifests = await this.#store.list();
      if (!Array.isArray(manifests)) throw new Error("store.list must return an array");
      return [...manifests].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("CLOUD_BACKUP_FAILED", `Backup list failed: ${failure.message}`, { cause: failure });
    }
  }

  async get(id: string): Promise<BackupManifest> {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new NexusError("CLOUD_INVALID", "Backup id must be a non-empty string", { details: { field: "id" } });
    }
    let manifest: BackupManifest | null;
    try {
      manifest = await this.#store.load(id);
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("CLOUD_BACKUP_FAILED", `Backup load failed: ${failure.message}`, { cause: failure });
    }
    if (manifest === null) {
      throw new NexusError("CLOUD_NOT_FOUND", `Backup not found: ${id}`, { details: { id } });
    }
    return manifest;
  }

  async restore(id: string, options: RestoreBackupOptions): Promise<RestoreResult> {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Restore options must be an object");
    }
    if (typeof options.target !== "object" || options.target === null || typeof options.target.writeFile !== "function") {
      throw new NexusError("CLOUD_INVALID_OPTION", "target must have writeFile", { details: { field: "target" } });
    }
    const manifest = await this.get(id);
    const restored: string[] = [];
    try {
      for (const file of manifest.files) {
        await options.target.writeFile(file.path, file.content);
        restored.push(file.path);
      }
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("CLOUD_RESTORE_FAILED", `Backup restore failed: ${failure.message}`, { cause: failure, details: { id } });
    }
    return { id: manifest.id, restored };
  }

  async delete(id: string): Promise<void> {
    await this.get(id);
    try {
      await this.#store.delete(id);
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("CLOUD_BACKUP_FAILED", `Backup delete failed: ${failure.message}`, { cause: failure, details: { id } });
    }
  }
}

export function createBackupManager(options: BackupManagerOptions): BackupManagerImpl {
  return new BackupManagerImpl(options);
}

/** Simple in-memory store for tests and small projects. */
export class InMemoryBackupStore implements BackupStore {
  readonly #manifests = new Map<string, BackupManifest>();

  async save(manifest: BackupManifest): Promise<void> {
    this.#manifests.set(manifest.id, manifest);
  }

  async load(id: string): Promise<BackupManifest | null> {
    return this.#manifests.get(id) ?? null;
  }

  async list(): Promise<BackupManifest[]> {
    return [...this.#manifests.values()];
  }

  async delete(id: string): Promise<void> {
    this.#manifests.delete(id);
  }
}

export function createInMemoryBackupStore(): InMemoryBackupStore {
  return new InMemoryBackupStore();
}
