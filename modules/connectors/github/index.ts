import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import type { Connector, ConnectorContext, ConnectorManifest } from "../types.ts";

const ID = "github";
const NAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

/** Minimal response shape used from fetch, so tests can inject a fake. */
export interface GitHubHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type GitHubFetch = (input: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<GitHubHttpResponse>;

export interface GitHubConnectorOptions {
  /** Personal access token. Never hard-code it; use the GITHUB_TOKEN environment variable. */
  readonly token?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly owner?: string;
  readonly repo?: string;
  readonly baseUrl?: string;
  readonly fetchImpl?: GitHubFetch;
  readonly timeoutMs?: number;
  readonly logger?: Logger;
}

export const GITHUB_MANIFEST: ConnectorManifest = Object.freeze({
  id: ID,
  name: "GitHub",
  version: "1.0.0",
  application: "github",
  description: "Reads repositories, issues, pull requests and files and writes issues and files through the GitHub REST API.",
  operations: Object.freeze([
    { name: "ping", description: "Checks the authenticated GitHub account." },
    { name: "getRepo", description: "Reads repository information." },
    { name: "listIssues", description: "Lists repository issues." },
    { name: "listPullRequests", description: "Lists repository pull requests." },
    { name: "getFile", description: "Reads a file from a branch or ref." },
    { name: "createIssue", description: "Creates a new issue.", destructive: true },
    { name: "createOrUpdateFile", description: "Creates or updates a file in the repository.", destructive: true },
  ]),
});

function encodePath(input: unknown): string {
  if (typeof input !== "string" || input.length === 0 || input.startsWith("/") || input.includes("\0")) {
    throw new NexusError("CONN_INVALID", "File path must be a non-empty relative path", { details: { field: "path" } });
  }
  const path = input;
  const parts = path.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw new NexusError("CONN_INVALID", "File path must stay inside the repository", { details: { field: "path" } });
  }
  return parts.map((part) => encodeURIComponent(part)).join("/");
}

function requireName(value: unknown, field: string): string {
  if (typeof value !== "string" || !NAME_PATTERN.test(value)) {
    throw new NexusError("CONN_INVALID", `${field} is invalid`, { details: { field } });
  }
  return value;
}

/**
 * Connector for the real GitHub REST API. Tokens come from the options or from
 * `GITHUB_TOKEN`; the connector never writes them to logs or errors.
 */
export function createGitHubConnector(options: GitHubConnectorOptions = {}): Connector {
  if (typeof options !== "object" || options === null) {
    throw new NexusError("CONN_INVALID_OPTION", "GitHub connector options must be an object");
  }
  const env = options.env ?? process.env;
  const baseUrl = (options.baseUrl ?? "https://api.github.com").replace(/\/+$/, "");
  const doFetch = options.fetchImpl ?? (globalThis.fetch as unknown as GitHubFetch);
  if (typeof doFetch !== "function") {
    throw new NexusError("CONN_INVALID_OPTION", "fetchImpl must be a function", { details: { field: "fetchImpl" } });
  }
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new NexusError("CONN_INVALID_OPTION", "timeoutMs must be a positive number", { details: { field: "timeoutMs" } });
  }
  if (options.owner !== undefined) requireName(options.owner, "owner");
  if (options.repo !== undefined) requireName(options.repo, "repo");
  let token: string | undefined;
  let contextLogger: Logger | undefined;

  const request = async <T>(method: string, path: string, body?: unknown, logger?: Logger): Promise<T> => {
    if (token === undefined) {
      throw new NexusError("CONN_CONNECTION_FAILED", "GitHub is not connected", { details: { id: ID } });
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "oliver-nexus-github-connector",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response: GitHubHttpResponse;
    try {
      response = await doFetch(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch (error) {
      (logger ?? contextLogger)?.error("GitHub request failed to send", { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("CONN_EXECUTION_FAILED", "GitHub request failed to send", { cause: error, details: { id: ID, method, path } });
    }
    if (!response.ok) {
      let message = "";
      try {
        const text = await response.text();
        message = text.slice(0, 300);
      } catch {
        message = "";
      }
      throw new NexusError("CONN_EXECUTION_FAILED", `GitHub request failed with status ${response.status}`, {
        details: { id: ID, status: response.status, method, path, message },
      });
    }
    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new NexusError("CONN_EXECUTION_FAILED", "GitHub returned invalid JSON", { cause: error, details: { id: ID, path } });
    }
  };

  const target = (input: unknown): { owner: string; repo: string } => {
    const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    const owner = value.owner === undefined ? options.owner : requireName(value.owner, "owner");
    const repo = value.repo === undefined ? options.repo : requireName(value.repo, "repo");
    if (typeof owner !== "string" || typeof repo !== "string") {
      throw new NexusError("CONN_INVALID", "owner and repo are required", { details: { field: "owner" } });
    }
    return { owner, repo };
  };

  return {
    manifest: GITHUB_MANIFEST,
    async connect(context: ConnectorContext): Promise<void> {
      contextLogger = context.logger;
      const resolved = options.token ?? env.GITHUB_TOKEN;
      if (typeof resolved !== "string" || resolved.trim().length === 0) {
        throw new NexusError("CONN_CONNECTION_FAILED", "GitHub token is missing; set GITHUB_TOKEN or the token option", { details: { id: ID } });
      }
      token = resolved.trim();
      try {
        if (options.owner !== undefined && options.repo !== undefined) {
          await request<unknown>("GET", `/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}`, undefined, context.logger);
        } else {
          await request<{ login?: string }>("GET", "/user", undefined, context.logger);
        }
      } catch (error) {
        token = undefined;
        throw error;
      }
      context.logger.info("GitHub connected");
    },
    disconnect(): void {
      token = undefined;
    },
    async health(): Promise<boolean> {
      if (token === undefined) return false;
      try {
        await request<unknown>("GET", "/rate_limit", undefined, contextLogger);
        return true;
      } catch {
        return false;
      }
    },
    async execute(operation: string, input: unknown, context: ConnectorContext): Promise<unknown> {
      const logger = context.logger;
      if (operation === "ping") {
        const user = await request<{ login?: string }>("GET", "/user", undefined, logger);
        return { ok: true, login: user.login ?? null };
      }
      if (operation === "getRepo") {
        const { owner, repo } = target(input);
        const data = await request<Record<string, unknown>>("GET", `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, undefined, logger);
        return {
          fullName: data.full_name ?? null,
          defaultBranch: data.default_branch ?? null,
          htmlUrl: data.html_url ?? null,
          private: data.private === true,
          openIssues: data.open_issues_count ?? 0,
        };
      }
      if (operation === "listIssues") {
        const { owner, repo } = target(input);
        const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
        const state = value.state === "closed" || value.state === "all" ? value.state : "open";
        const perPage = typeof value.perPage === "number" && Number.isInteger(value.perPage) && value.perPage > 0 && value.perPage <= 100 ? value.perPage : 30;
        const data = await request<Array<Record<string, unknown>>>(
          "GET",
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${state}&per_page=${perPage}`,
          undefined,
          logger,
        );
        return data
          .filter((item) => item.pull_request === undefined)
          .map((item) => ({ number: item.number, title: item.title, state: item.state, htmlUrl: item.html_url }));
      }
      if (operation === "listPullRequests") {
        const { owner, repo } = target(input);
        const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
        const state = value.state === "closed" || value.state === "all" ? value.state : "open";
        const data = await request<Array<Record<string, unknown>>>(
          "GET",
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${state}`,
          undefined,
          logger,
        );
        return data.map((item) => ({ number: item.number, title: item.title, state: item.state, htmlUrl: item.html_url }));
      }
      if (operation === "getFile") {
        const { owner, repo } = target(input);
        const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
        const path = encodePath(value.path);
        const ref = typeof value.ref === "string" && value.ref.length > 0 ? `?ref=${encodeURIComponent(value.ref)}` : "";
        const data = await request<Record<string, unknown>>(
          "GET",
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}${ref}`,
          undefined,
          logger,
        );
        const encoded = typeof data.content === "string" ? data.content.replace(/\s/g, "") : "";
        const content = Buffer.from(encoded, "base64").toString("utf8");
        return { path: data.path ?? path, sha: data.sha ?? null, size: data.size ?? content.length, content };
      }
      if (operation === "createIssue") {
        const { owner, repo } = target(input);
        const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
        if (typeof value.title !== "string" || value.title.trim().length === 0) {
          throw new NexusError("CONN_INVALID", "Issue title is required", { details: { field: "title" } });
        }
        const body: Record<string, unknown> = { title: value.title };
        if (typeof value.body === "string") body.body = value.body;
        if (Array.isArray(value.labels) && value.labels.every((item) => typeof item === "string")) body.labels = value.labels;
        const data = await request<Record<string, unknown>>(
          "POST",
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
          body,
          logger,
        );
        return { number: data.number, title: data.title, htmlUrl: data.html_url };
      }
      if (operation === "createOrUpdateFile") {
        const { owner, repo } = target(input);
        const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
        const path = encodePath(value.path);
        if (typeof value.content !== "string") throw new NexusError("CONN_INVALID", "File content must be a string", { details: { field: "content" } });
        if (typeof value.message !== "string" || value.message.trim().length === 0) {
          throw new NexusError("CONN_INVALID", "Commit message is required", { details: { field: "message" } });
        }
        const body: Record<string, unknown> = {
          message: value.message,
          content: Buffer.from(value.content, "utf8").toString("base64"),
        };
        if (typeof value.sha === "string" && value.sha.length > 0) body.sha = value.sha;
        if (typeof value.branch === "string" && value.branch.length > 0) body.branch = value.branch;
        const data = await request<Record<string, unknown>>(
          "PUT",
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}`,
          body,
          logger,
        );
        const commit = (data.commit ?? {}) as Record<string, unknown>;
        const content = (data.content ?? {}) as Record<string, unknown>;
        return { path: content.path ?? path, sha: content.sha ?? null, commitSha: commit.sha ?? null };
      }
      throw new NexusError("CONN_OPERATION_UNKNOWN", `Unknown GitHub operation: ${operation}`, { details: { id: ID, operation } });
    },
  };
}
