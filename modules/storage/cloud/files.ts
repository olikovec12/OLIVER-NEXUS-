import { isNexusError, NexusError, toError } from "../../../core/engine/index.ts";

export interface CloudRemoteEntry {
  readonly path: string;
  readonly name: string;
  readonly isDirectory: boolean;
  readonly size: number | null;
  readonly lastModified: string | null;
}

export interface CloudDownloadResult {
  readonly content: string;
  readonly size: number;
}

export interface CloudUploadResult {
  readonly created: boolean;
}

export interface CloudFolderResult {
  readonly created: boolean;
}

/** Low-level remote operations. Paths are relative to the connection base folder. */
export interface CloudFileTransport {
  list(path: string): Promise<CloudRemoteEntry[]>;
  stat(path: string): Promise<CloudRemoteEntry>;
  downloadFile(path: string): Promise<CloudDownloadResult>;
  uploadFile(path: string, content: string, options?: { readonly contentType?: string }): Promise<CloudUploadResult>;
  createFolder(path: string): Promise<CloudFolderResult>;
  delete(path: string): Promise<void>;
}

export interface CloudFileManagerOptions {
  readonly transport: CloudFileTransport;
  readonly connectionId: string;
  /** Folder on the remote storage that holds all files of this manager. Defaults to "". */
  readonly rootPath?: string;
}

const TRANSPORT_METHODS = ["list", "stat", "downloadFile", "uploadFile", "createFolder", "delete"] as const;

function normalizeRelative(input: unknown, allowEmpty: boolean, code: "CLOUD_INVALID" | "CLOUD_INVALID_OPTION"): string {
  if (typeof input !== "string" || input.includes("\0") || input.includes("\\") || input.startsWith("/")) {
    throw new NexusError(code, "Path must be a relative path without backslashes", { details: { field: "path" } });
  }
  const trimmed = input.replace(/\/+$/, "");
  if (trimmed.length === 0) {
    if (allowEmpty) return "";
    throw new NexusError(code, "Path must not be empty", { details: { field: "path" } });
  }
  const parts = trimmed.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw new NexusError(code, "Path must stay inside the cloud folder", { details: { field: "path" } });
  }
  return parts.join("/");
}

function joinPath(root: string, relative: string): string {
  if (root.length === 0) return relative;
  return relative.length === 0 ? root : `${root}/${relative}`;
}

function stripRoot(remotePath: string, root: string): string {
  if (root.length === 0) return remotePath;
  const prefix = `/${root}`;
  if (remotePath === prefix) return "/";
  if (remotePath.startsWith(`${prefix}/`)) return remotePath.slice(prefix.length);
  return remotePath;
}

function validateEntry(value: unknown, label: string): CloudRemoteEntry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new NexusError("CLOUD_INVALID", `${label} returned an invalid entry`);
  }
  const entry = value as Record<string, unknown>;
  if (typeof entry.path !== "string" || typeof entry.name !== "string" || typeof entry.isDirectory !== "boolean") {
    throw new NexusError("CLOUD_INVALID", `${label} returned an invalid entry`);
  }
  return {
    path: entry.path,
    name: entry.name,
    isDirectory: entry.isDirectory,
    size: typeof entry.size === "number" ? entry.size : null,
    lastModified: typeof entry.lastModified === "string" ? entry.lastModified : null,
  };
}

/** File operations on one cloud folder. All paths are relative to `rootPath`. */
export class CloudFileManagerImpl {
  readonly connectionId: string;
  readonly rootPath: string;
  readonly #transport: CloudFileTransport;

  constructor(options: CloudFileManagerOptions) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Cloud file manager options must be an object");
    }
    if (typeof options.transport !== "object" || options.transport === null) {
      throw new NexusError("CLOUD_INVALID_OPTION", "transport must be an object", { details: { field: "transport" } });
    }
    for (const method of TRANSPORT_METHODS) {
      if (typeof (options.transport as unknown as Record<string, unknown>)[method] !== "function") {
        throw new NexusError("CLOUD_INVALID_OPTION", `transport.${method} must be a function`, { details: { field: "transport" } });
      }
    }
    if (typeof options.connectionId !== "string" || options.connectionId.trim().length === 0) {
      throw new NexusError("CLOUD_INVALID_OPTION", "connectionId must be a non-empty string", { details: { field: "connectionId" } });
    }
    this.#transport = options.transport;
    this.connectionId = options.connectionId.trim();
    this.rootPath = normalizeRelative(options.rootPath ?? "", true, "CLOUD_INVALID_OPTION");
  }

  async list(path = ""): Promise<CloudRemoteEntry[]> {
    const relative = normalizeRelative(path, true, "CLOUD_INVALID");
    const remote = joinPath(this.rootPath, relative);
    const entries = await this.#call("List", "CLOUD_REQUEST_FAILED", () => this.#transport.list(remote));
    if (!Array.isArray(entries)) {
      throw new NexusError("CLOUD_INVALID", "List returned an invalid result");
    }
    return entries.map((item) => {
      const entry = validateEntry(item, "List");
      return { ...entry, path: stripRoot(entry.path, this.rootPath) };
    });
  }

  async stat(path: string): Promise<CloudRemoteEntry> {
    const relative = normalizeRelative(path, false, "CLOUD_INVALID");
    const remote = joinPath(this.rootPath, relative);
    const entry = await this.#call("Stat", "CLOUD_REQUEST_FAILED", () => this.#transport.stat(remote));
    const valid = validateEntry(entry, "Stat");
    return { ...valid, path: stripRoot(valid.path, this.rootPath) };
  }

  async exists(path: string): Promise<boolean> {
    try {
      await this.stat(path);
      return true;
    } catch (error) {
      if (isNexusError(error, "CLOUD_NOT_FOUND")) return false;
      throw error;
    }
  }

  async read(path: string): Promise<{ readonly path: string; readonly content: string; readonly size: number }> {
    const relative = normalizeRelative(path, false, "CLOUD_INVALID");
    const remote = joinPath(this.rootPath, relative);
    const result = await this.#call("Download", "CLOUD_DOWNLOAD_FAILED", () => this.#transport.downloadFile(remote));
    if (typeof result !== "object" || result === null || typeof result.content !== "string") {
      throw new NexusError("CLOUD_INVALID", "Download returned an invalid result");
    }
    const size = typeof result.size === "number" ? result.size : Buffer.byteLength(result.content, "utf8");
    return { path: relative, content: result.content, size };
  }

  async write(
    path: string,
    content: string,
    options: { readonly contentType?: string } = {},
  ): Promise<{ readonly path: string; readonly created: boolean; readonly size: number }> {
    const relative = normalizeRelative(path, false, "CLOUD_INVALID");
    if (typeof content !== "string") {
      throw new NexusError("CLOUD_INVALID", "File content must be a string", { details: { field: "content" } });
    }
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Write options must be an object");
    }
    if (options.contentType !== undefined && typeof options.contentType !== "string") {
      throw new NexusError("CLOUD_INVALID_OPTION", "contentType must be a string", { details: { field: "contentType" } });
    }
    const remote = joinPath(this.rootPath, relative);
    const result = await this.#call("Upload", "CLOUD_UPLOAD_FAILED", () =>
      this.#transport.uploadFile(remote, content, options.contentType === undefined ? undefined : { contentType: options.contentType }),
    );
    if (typeof result !== "object" || result === null || typeof result.created !== "boolean") {
      throw new NexusError("CLOUD_INVALID", "Upload returned an invalid result");
    }
    return { path: relative, created: result.created, size: Buffer.byteLength(content, "utf8") };
  }

  async mkdir(path: string): Promise<{ readonly path: string; readonly created: boolean }> {
    const relative = normalizeRelative(path, false, "CLOUD_INVALID");
    const remote = joinPath(this.rootPath, relative);
    const result = await this.#call("Create folder", "CLOUD_REQUEST_FAILED", () => this.#transport.createFolder(remote));
    if (typeof result !== "object" || result === null || typeof result.created !== "boolean") {
      throw new NexusError("CLOUD_INVALID", "Create folder returned an invalid result");
    }
    return { path: relative, created: result.created };
  }

  async remove(path: string): Promise<{ readonly path: string; readonly deleted: true }> {
    const relative = normalizeRelative(path, false, "CLOUD_INVALID");
    const remote = joinPath(this.rootPath, relative);
    await this.#call("Delete", "CLOUD_REQUEST_FAILED", () => this.#transport.delete(remote));
    return { path: relative, deleted: true };
  }

  async #call<T>(label: string, code: "CLOUD_REQUEST_FAILED" | "CLOUD_UPLOAD_FAILED" | "CLOUD_DOWNLOAD_FAILED", action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (isNexusError(error, "CLOUD_NOT_FOUND")) throw error;
      const failure = toError(error);
      throw new NexusError(code, `${label} failed: ${failure.message}`, { cause: failure, details: { connectionId: this.connectionId } });
    }
  }
}

export function createCloudFileManager(options: CloudFileManagerOptions): CloudFileManagerImpl {
  return new CloudFileManagerImpl(options);
}
