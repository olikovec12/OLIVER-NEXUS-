import { NexusError, toError } from "../../../core/engine/index.ts";
import type { CloudFileManagerImpl } from "./files.ts";

export type SyncStrategy = "manual" | "local-wins" | "remote-wins";

export interface SyncPlan {
  /** Local paths to upload to the cloud. */
  readonly upload: readonly string[];
  /** Remote paths to download to the local store. */
  readonly download: readonly string[];
  /** Paths that exist on both sides with the same content. */
  readonly unchanged: readonly string[];
  /** Paths with different content on both sides (only with the `manual` strategy). */
  readonly conflicts: readonly string[];
}

export interface SyncLocalStore {
  /** Returns local files as a map of relative path to text content. */
  listFiles(): Promise<ReadonlyMap<string, string>>;
  writeFile(path: string, content: string): Promise<void>;
}

export interface SyncCloudFolderOptions {
  readonly local: SyncLocalStore;
  readonly remote: CloudFileManagerImpl;
  /** Defaults to `manual`: conflicts stop the sync with `CLOUD_CONFLICT`. */
  readonly strategy?: SyncStrategy;
}

export interface SyncResult {
  readonly uploaded: readonly string[];
  readonly downloaded: readonly string[];
  readonly unchanged: readonly string[];
  readonly conflicts: readonly string[];
}

const STRATEGIES: readonly SyncStrategy[] = ["manual", "local-wins", "remote-wins"];

function validatePath(path: string): string {
  if (
    typeof path !== "string" ||
    path.length === 0 ||
    path.includes("\0") ||
    path.includes("\\") ||
    path.startsWith("/") ||
    path.endsWith("/")
  ) {
    throw new NexusError("CLOUD_INVALID", `Invalid sync path: ${String(path)}`, { details: { path } });
  }
  const parts = path.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw new NexusError("CLOUD_INVALID", `Invalid sync path: ${path}`, { details: { path } });
  }
  return path;
}

function validateMap(map: unknown, side: string): ReadonlyMap<string, string> {
  if (!(map instanceof Map)) {
    throw new NexusError("CLOUD_INVALID_OPTION", `${side} files must be a Map`, { details: { field: side } });
  }
  for (const [path, content] of map) {
    validatePath(path);
    if (typeof content !== "string") {
      throw new NexusError("CLOUD_INVALID", `${side} content for ${path} must be a string`, { details: { path } });
    }
  }
  return map as ReadonlyMap<string, string>;
}

/** Compares local and remote files and returns the actions needed to make them equal. */
export function planSync(
  local: ReadonlyMap<string, string>,
  remote: ReadonlyMap<string, string>,
  strategy: SyncStrategy = "manual",
): SyncPlan {
  if (!STRATEGIES.includes(strategy)) {
    throw new NexusError("CLOUD_INVALID_OPTION", "strategy must be manual, local-wins or remote-wins", { details: { field: "strategy" } });
  }
  validateMap(local, "local");
  validateMap(remote, "remote");
  const upload: string[] = [];
  const download: string[] = [];
  const unchanged: string[] = [];
  const conflicts: string[] = [];
  const paths = [...new Set([...local.keys(), ...remote.keys()])].sort();
  for (const path of paths) {
    const localContent = local.get(path);
    const remoteContent = remote.get(path);
    if (localContent !== undefined && remoteContent === undefined) {
      upload.push(path);
    } else if (localContent === undefined && remoteContent !== undefined) {
      download.push(path);
    } else if (localContent === remoteContent) {
      unchanged.push(path);
    } else if (strategy === "local-wins") {
      upload.push(path);
    } else if (strategy === "remote-wins") {
      download.push(path);
    } else {
      conflicts.push(path);
    }
  }
  return { upload, download, unchanged, conflicts };
}

/** Reads all remote files under the manager root into a path -> content map. */
export async function listRemoteFiles(remote: CloudFileManagerImpl, path = ""): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const entries = await remote.list(path);
  for (const entry of entries) {
    const relative = entry.path.replace(/^\/+/, "");
    if (entry.isDirectory) {
      const nested = await listRemoteFiles(remote, relative);
      for (const [nestedPath, content] of nested) result.set(nestedPath, content);
    } else {
      const file = await remote.read(relative);
      result.set(relative, file.content);
    }
  }
  return result;
}

/** Synchronizes one cloud folder with a local store. */
export async function syncCloudFolder(options: SyncCloudFolderOptions): Promise<SyncResult> {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new NexusError("CLOUD_INVALID_OPTION", "Sync options must be an object");
  }
  const strategy = options.strategy ?? "manual";
  if (!STRATEGIES.includes(strategy)) {
    throw new NexusError("CLOUD_INVALID_OPTION", "strategy must be manual, local-wins or remote-wins", { details: { field: "strategy" } });
  }
  if (
    typeof options.local !== "object" ||
    options.local === null ||
    typeof options.local.listFiles !== "function" ||
    typeof options.local.writeFile !== "function"
  ) {
    throw new NexusError("CLOUD_INVALID_OPTION", "local must have listFiles and writeFile", { details: { field: "local" } });
  }
  if (
    typeof options.remote !== "object" ||
    options.remote === null ||
    typeof options.remote.list !== "function" ||
    typeof options.remote.read !== "function" ||
    typeof options.remote.write !== "function"
  ) {
    throw new NexusError("CLOUD_INVALID_OPTION", "remote must be a cloud file manager", { details: { field: "remote" } });
  }
  let localFiles: ReadonlyMap<string, string>;
  let remoteFiles: Map<string, string>;
  try {
    localFiles = await options.local.listFiles();
    remoteFiles = await listRemoteFiles(options.remote);
  } catch (error) {
    if (error instanceof NexusError && (error.code === "CLOUD_INVALID" || error.code === "CLOUD_INVALID_OPTION")) throw error;
    const failure = toError(error);
    throw new NexusError("CLOUD_SYNC_FAILED", `Sync scan failed: ${failure.message}`, { cause: failure });
  }
  const plan = planSync(localFiles, remoteFiles, strategy);
  if (plan.conflicts.length > 0) {
    throw new NexusError("CLOUD_CONFLICT", `Sync found ${plan.conflicts.length} conflicting file(s)`, {
      details: { conflicts: plan.conflicts },
    });
  }
  try {
    for (const path of plan.upload) {
      await options.remote.write(path, localFiles.get(path) as string);
    }
    for (const path of plan.download) {
      await options.local.writeFile(path, remoteFiles.get(path) as string);
    }
  } catch (error) {
    const failure = toError(error);
    throw new NexusError("CLOUD_SYNC_FAILED", `Sync failed: ${failure.message}`, { cause: failure });
  }
  return {
    uploaded: plan.upload,
    downloaded: plan.download,
    unchanged: plan.unchanged,
    conflicts: plan.conflicts,
  };
}
