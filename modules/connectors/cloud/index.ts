import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import type { Connector, ConnectorContext, ConnectorManifest } from "../types.ts";

const ID = "cloud";

/** Minimal response shape used from fetch, so tests can inject a fake. */
export interface CloudHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export type CloudFetch = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<CloudHttpResponse>;

export interface CloudConnectorOptions {
  /** Storage backend. Only WebDAV-compatible storage is supported. */
  readonly provider?: "webdav";
  /** Base URL of the storage, for example https://cloud.example.com/remote.php/dav/files/me */
  readonly baseUrl?: string;
  /** Bearer token. Never hard-code it; use the CLOUD_TOKEN environment variable. */
  readonly token?: string;
  /** Basic auth user name. Use the CLOUD_USERNAME environment variable. */
  readonly username?: string;
  /** Basic auth password. Use the CLOUD_PASSWORD environment variable. */
  readonly password?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: CloudFetch;
  readonly timeoutMs?: number;
  readonly logger?: Logger;
}

export const CLOUD_MANIFEST: ConnectorManifest = Object.freeze({
  id: ID,
  name: "Cloud storage",
  version: "1.0.0",
  application: "cloud",
  description: "Reads, lists, uploads and removes files on WebDAV-compatible cloud storage.",
  operations: Object.freeze([
    { name: "ping", description: "Checks that the storage is reachable and authorized." },
    { name: "list", description: "Lists entries in a folder." },
    { name: "stat", description: "Reads metadata of one file or folder." },
    { name: "downloadFile", description: "Downloads a text file." },
    { name: "uploadFile", description: "Creates or overwrites a text file.", destructive: true },
    { name: "createFolder", description: "Creates a folder.", destructive: true },
    { name: "delete", description: "Deletes a file or folder.", destructive: true },
  ]),
});

/** Validates and encodes a relative storage path. An empty path means the base folder. */
export function encodeCloudPath(input: unknown, allowEmpty = false): string {
  if (typeof input !== "string" || input.includes("\0") || input.includes("\\") || input.startsWith("/")) {
    throw new NexusError("CONN_INVALID", "Path must be a relative path without backslashes", { details: { field: "path" } });
  }
  const trimmed = input.replace(/\/+$/, "");
  if (trimmed.length === 0) {
    if (allowEmpty) return "";
    throw new NexusError("CONN_INVALID", "Path must not be empty", { details: { field: "path" } });
  }
  const parts = trimmed.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw new NexusError("CONN_INVALID", "Path must stay inside the storage base folder", { details: { field: "path" } });
  }
  return parts.map((part) => encodeURIComponent(part)).join("/");
}

function decodeHref(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

function readTag(block: string, tag: string): string | undefined {
  const match = new RegExp(`<(?:[A-Za-z0-9-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9-]+:)?${tag}>`, "i").exec(block);
  return match === null ? undefined : match[1] ?? undefined;
}

interface DavEntry {
  readonly path: string;
  readonly name: string;
  readonly isDirectory: boolean;
  readonly size: number | null;
  readonly lastModified: string | null;
}

/** Parses the minimal fields OLIVER NEXUS needs from a WebDAV multistatus XML body. */
export function parseWebDavMultiStatus(xml: string): DavEntry[] {
  if (typeof xml !== "string" || !/<(?:[A-Za-z0-9-]+:)?multistatus[\s>]/i.test(xml)) {
    throw new NexusError("CONN_EXECUTION_FAILED", "Cloud storage returned an invalid WebDAV response", { details: { id: ID } });
  }
  const entries: DavEntry[] = [];
  const responsePattern = /<(?:[A-Za-z0-9-]+:)?response[\s>][\s\S]*?<\/(?:[A-Za-z0-9-]+:)?response>/gi;
  for (const match of xml.matchAll(responsePattern)) {
    const block = match[0];
    const rawHref = readTag(block, "href");
    if (rawHref === undefined) continue;
    const href = decodeHref(rawHref.trim().replace(/^<|>$/g, ""));
    const withoutSlash = href.replace(/\/+$/, "");
    const segments = withoutSlash.split("/").filter((part) => part.length > 0);
    const name = segments.length === 0 ? "" : segments[segments.length - 1] ?? "";
    const isDirectory = /<(?:[A-Za-z0-9-]+:)?collection\s*\/?>/i.test(block) || href.endsWith("/");
    const lengthText = readTag(block, "getcontentlength");
    const lengthValue = lengthText === undefined ? NaN : Number(lengthText.trim());
    const modified = readTag(block, "getlastmodified");
    entries.push({
      path: `/${segments.map((part) => part).join("/")}`,
      name,
      isDirectory,
      size: Number.isFinite(lengthValue) ? lengthValue : null,
      lastModified: modified === undefined ? null : modified.trim(),
    });
  }
  return entries;
}

/** Connector for WebDAV-compatible cloud storage (for example Nextcloud or ownCloud). */
export function createCloudConnector(options: CloudConnectorOptions = {}): Connector {
  if (typeof options !== "object" || options === null) {
    throw new NexusError("CONN_INVALID_OPTION", "Cloud connector options must be an object");
  }
  const provider = options.provider ?? "webdav";
  if (provider !== "webdav") {
    throw new NexusError("CONN_INVALID_OPTION", "Unsupported cloud provider", { details: { field: "provider" } });
  }
  const env = options.env ?? process.env;
  const rawBase = options.baseUrl ?? env.CLOUD_BASE_URL;
  if (typeof rawBase !== "string" || rawBase.trim().length === 0) {
    throw new NexusError("CONN_INVALID_OPTION", "baseUrl is required", { details: { field: "baseUrl" } });
  }
  let parsedBase: URL;
  try {
    parsedBase = new URL(rawBase.trim());
  } catch {
    throw new NexusError("CONN_INVALID_OPTION", "baseUrl must be a valid URL", { details: { field: "baseUrl" } });
  }
  if (parsedBase.protocol !== "https:" && parsedBase.protocol !== "http:") {
    throw new NexusError("CONN_INVALID_OPTION", "baseUrl must use http or https", { details: { field: "baseUrl" } });
  }
  const baseUrl = rawBase.trim().replace(/\/+$/, "");
  const basePath = "/" + parsedBase.pathname.split("/").filter((part) => part.length > 0).join("/");
  const relativePath = (entryPath: string): string =>
    entryPath === basePath ? "/" : entryPath.startsWith(`${basePath}/`) ? entryPath.slice(basePath.length) : entryPath;
  const doFetch = options.fetchImpl ?? (globalThis.fetch as unknown as CloudFetch);
  if (typeof doFetch !== "function") {
    throw new NexusError("CONN_INVALID_OPTION", "fetchImpl must be a function", { details: { field: "fetchImpl" } });
  }
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new NexusError("CONN_INVALID_OPTION", "timeoutMs must be a positive number", { details: { field: "timeoutMs" } });
  }
  const username = options.username ?? env.CLOUD_USERNAME;
  const password = options.password ?? env.CLOUD_PASSWORD;
  if (username !== undefined && password !== undefined && (username.length === 0 || password.length === 0)) {
    throw new NexusError("CONN_INVALID_OPTION", "username and password must not be empty", { details: { field: "username" } });
  }
  let token: string | undefined;
  let contextLogger: Logger | undefined;

  const authHeader = (): string => {
    const resolvedToken = options.token ?? env.CLOUD_TOKEN;
    if (typeof resolvedToken === "string" && resolvedToken.trim().length > 0) return `Bearer ${resolvedToken.trim()}`;
    if (typeof username === "string" && typeof password === "string" && username.length > 0 && password.length > 0) {
      return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
    }
    throw new NexusError("CONN_CONNECTION_FAILED", "Cloud credentials are missing; set CLOUD_TOKEN or CLOUD_USERNAME and CLOUD_PASSWORD", {
      details: { id: ID },
    });
  };

  const request = async (
    method: string,
    path: string,
    init: { body?: string; headers?: Record<string, string>; allow?: number[] } = {},
    logger?: Logger,
  ): Promise<{ status: number; text: string }> => {
    if (token === undefined) {
      throw new NexusError("CONN_CONNECTION_FAILED", "Cloud storage is not connected", { details: { id: ID } });
    }
    const headers: Record<string, string> = { Authorization: token, ...(init.headers ?? {}) };
    let response: CloudHttpResponse;
    try {
      response = await doFetch(`${baseUrl}${path === "" ? "/" : `/${path}`}`, {
        method,
        headers,
        ...(init.body === undefined ? {} : { body: init.body }),
      });
    } catch (error) {
      (logger ?? contextLogger)?.error("Cloud request failed to send", { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("CONN_EXECUTION_FAILED", "Cloud request failed to send", { cause: error, details: { id: ID, method } });
    }
    const allowed = init.allow ?? [200, 201, 204, 207];
    if (!allowed.includes(response.status)) {
      let snippet = "";
      try {
        snippet = (await response.text()).slice(0, 300);
      } catch {
        snippet = "";
      }
      throw new NexusError("CONN_EXECUTION_FAILED", `Cloud request failed with status ${response.status}`, {
        details: { id: ID, status: response.status, method, message: snippet },
      });
    }
    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      throw new NexusError("CONN_EXECUTION_FAILED", "Cloud returned an unreadable response", { cause: error, details: { id: ID, method } });
    }
    return { status: response.status, text };
  };

  const propfind = async (path: string, depth: 0 | 1, logger?: Logger): Promise<DavEntry[]> => {
    const result = await request(
      "PROPFIND",
      path,
      { headers: { Depth: String(depth), "Content-Type": "application/xml; charset=utf-8" }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:allprop/></d:propfind>' },
      logger,
    );
    return parseWebDavMultiStatus(result.text);
  };

  return {
    manifest: CLOUD_MANIFEST,
    async connect(context: ConnectorContext): Promise<void> {
      contextLogger = context.logger;
      const header = authHeader();
      token = header;
      try {
        await request("PROPFIND", "", {
          headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
          body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:propname/></d:propfind>',
        }, context.logger);
      } catch (error) {
        token = undefined;
        throw error;
      }
      context.logger.info("Cloud storage connected");
    },
    disconnect(): void {
      token = undefined;
    },
    async health(): Promise<boolean> {
      if (token === undefined) return false;
      try {
        await request("PROPFIND", "", {
          headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
          body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:propname/></d:propfind>',
        }, contextLogger);
        return true;
      } catch {
        return false;
      }
    },
    async execute(operation: string, input: unknown, context: ConnectorContext): Promise<unknown> {
      const logger = context.logger;
      const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
      if (operation === "ping") {
        const result = await request("PROPFIND", "", {
          headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
          body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:propname/></d:propfind>',
        }, logger);
        return { ok: true, status: result.status };
      }
      if (operation === "list") {
        const path = encodeCloudPath(value.path ?? "", true);
        const entries = await propfind(path, 1, logger);
        const selfPath = path === "" ? basePath : `${basePath}/${decodeHref(path)}`;
        return entries
          .filter((entry) => entry.name.length > 0 && entry.path !== selfPath)
          .map((entry) => ({ ...entry, path: relativePath(entry.path) }))
          .sort((left, right) => left.path.localeCompare(right.path));
      }
      if (operation === "stat") {
        const path = encodeCloudPath(value.path);
        const entries = await propfind(path, 0, logger);
        const first = entries[0];
        if (first === undefined) {
          throw new NexusError("CONN_EXECUTION_FAILED", "Cloud storage returned no metadata for the path", { details: { id: ID, path: value.path } });
        }
        return { ...first, path: relativePath(first.path) };
      }
      if (operation === "downloadFile") {
        const path = encodeCloudPath(value.path);
        const result = await request("GET", path, { headers: { Accept: "text/plain, */*" } }, logger);
        return { path: value.path, content: result.text, size: Buffer.byteLength(result.text, "utf8") };
      }
      if (operation === "uploadFile") {
        const path = encodeCloudPath(value.path);
        if (typeof value.content !== "string") {
          throw new NexusError("CONN_INVALID", "File content must be a string", { details: { field: "content" } });
        }
        const result = await request(
          "PUT",
          path,
          { body: value.content, headers: { "Content-Type": typeof value.contentType === "string" ? value.contentType : "text/plain; charset=utf-8" } },
          logger,
        );
        return { path: value.path, created: result.status === 201, status: result.status, size: Buffer.byteLength(value.content, "utf8") };
      }
      if (operation === "createFolder") {
        const path = encodeCloudPath(value.path);
        const result = await request("MKCOL", path, {}, logger);
        return { path: value.path, created: result.status === 201, status: result.status };
      }
      if (operation === "delete") {
        const path = encodeCloudPath(value.path);
        const result = await request("DELETE", path, {}, logger);
        return { path: value.path, deleted: true, status: result.status };
      }
      throw new NexusError("CONN_OPERATION_UNKNOWN", `Unknown cloud operation: ${operation}`, { details: { id: ID, operation } });
    },
  };
}
