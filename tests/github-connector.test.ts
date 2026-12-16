import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createConnectorManager } from "../modules/connectors/index.ts";
import { GITHUB_MANIFEST, createGitHubConnector, type GitHubFetch } from "../modules/connectors/github/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function fakeFetch(responder: (call: Call) => { status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = [];
  const impl: GitHubFetch = async (url, init) => {
    const call: Call = { url, method: init.method, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }) };
    calls.push(call);
    const result = responder(call);
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => result.json ?? {},
      text: async () => result.text ?? JSON.stringify(result.json ?? {}),
    };
  };
  return { impl, calls };
}

function setup(fetchImpl: GitHubFetch, extra: Record<string, unknown> = {}) {
  return createGitHubConnector({
    token: "ghp_test_token",
    owner: "olikovec12",
    repo: "OLIVER-NEXUS-",
    baseUrl: "https://api.github.test",
    fetchImpl,
    ...extra,
  });
}

describe("connectors: github", () => {
  it("declares the manifest, validates options and requires a token", async () => {
    assert.equal(GITHUB_MANIFEST.id, "github");
    assert.equal(GITHUB_MANIFEST.application, "github");
    assert.equal(GITHUB_MANIFEST.operations.find((op) => op.name === "createIssue")?.destructive, true);
    assert.equal(GITHUB_MANIFEST.operations.find((op) => op.name === "createOrUpdateFile")?.destructive, true);
    assert.throws(() => createGitHubConnector(null as never), code("CONN_INVALID_OPTION"));
    assert.throws(() => createGitHubConnector({ fetchImpl: "no" as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createGitHubConnector({ timeoutMs: 0 }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createGitHubConnector({ owner: "bad owner!" }), code("CONN_INVALID"));
    const { impl } = fakeFetch(() => ({ json: {} }));
    const noToken = createConnectorManager();
    noToken.register(createGitHubConnector({ env: {}, fetchImpl: impl }));
    await assert.rejects(noToken.connect("github"), code("CONN_CONNECTION_FAILED"));
  });

  it("connects with a token, sends GitHub headers and reports health", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.url.endsWith("/rate_limit")) return { json: { resources: {} } };
      if (call.url.endsWith("/user")) return { json: { login: "tester" } };
      return { json: { full_name: "olikovec12/OLIVER-NEXUS-" } };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("github");
    assert.equal(calls[0]?.url, "https://api.github.test/repos/olikovec12/OLIVER-NEXUS-");
    assert.equal(calls[0]?.headers.Authorization, "Bearer ghp_test_token");
    assert.equal(calls[0]?.headers.Accept, "application/vnd.github+json");
    assert.equal(calls[0]?.headers["X-GitHub-Api-Version"], "2022-11-28");
    assert.equal(await manager.health("github"), true);
    const ping = await manager.execute<{ ok: boolean; login: string }>("github", "ping", null);
    assert.deepEqual(ping, { ok: true, login: "tester" });
    const repo = await manager.execute("github", "getRepo", { owner: "olikovec12", repo: "Other" });
    assert.deepEqual(repo, { fullName: "olikovec12/OLIVER-NEXUS-", defaultBranch: null, htmlUrl: null, private: false, openIssues: 0 });
    await manager.disconnect("github");
    await assert.rejects(manager.execute("github", "ping", null), code("CONN_NOT_CONNECTED"));
  });

  it("lists issues and pull requests", async () => {
    const { impl } = fakeFetch((call) => {
      if (call.url.includes("/pulls")) return { json: [{ number: 2, title: "PR", state: "open", html_url: "https://github.com/pr/2" }] };
      return {
        json: [
          { number: 1, title: "Issue", state: "open", html_url: "https://github.com/i/1" },
          { number: 2, title: "PR", state: "open", html_url: "https://github.com/pr/2", pull_request: {} },
        ],
      };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("github");
    const issues = await manager.execute<unknown[]>("github", "listIssues", { state: "all", perPage: 10 });
    assert.deepEqual(issues, [{ number: 1, title: "Issue", state: "open", htmlUrl: "https://github.com/i/1" }]);
    const pulls = await manager.execute<unknown[]>("github", "listPullRequests", {});
    assert.deepEqual(pulls, [{ number: 2, title: "PR", state: "open", htmlUrl: "https://github.com/pr/2" }]);
  });

  it("creates issues and commits files, and reads files with base64 decoding", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.method === "PUT") return { json: { content: { path: "notes.txt", sha: "blob1" }, commit: { sha: "commit1" } } };
      if (call.method === "POST") return { json: { number: 7, title: "Bug", html_url: "https://github.com/i/7" } };
      return { json: { path: "notes.txt", sha: "blob1", size: 11, content: Buffer.from("hello world").toString("base64") } };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("github");
    const issue = await manager.execute("github", "createIssue", { title: "Bug", body: "Details", labels: ["bug"] });
    assert.deepEqual(issue, { number: 7, title: "Bug", htmlUrl: "https://github.com/i/7" });
    const issueCall = calls.find((call) => call.method === "POST");
    assert.deepEqual(JSON.parse(issueCall?.body ?? "{}"), { title: "Bug", body: "Details", labels: ["bug"] });
    const file = await manager.execute("github", "getFile", { path: "docs/notes.txt", ref: "main" });
    assert.deepEqual(file, { path: "notes.txt", sha: "blob1", size: 11, content: "hello world" });
    const commit = await manager.execute("github", "createOrUpdateFile", { path: "notes.txt", content: "new", message: "Update", sha: "old", branch: "main" });
    assert.deepEqual(commit, { path: "notes.txt", sha: "blob1", commitSha: "commit1" });
    const push = calls.find((call) => call.method === "PUT");
    const body = JSON.parse(push?.body ?? "{}");
    assert.equal(body.content, Buffer.from("new").toString("base64"));
    assert.equal(body.message, "Update");
    assert.equal(body.sha, "old");
    assert.equal(body.branch, "main");
  });

  it("validates inputs and maps HTTP and network failures", async () => {
    const { impl } = fakeFetch((call) => {
      if (call.url.includes("forbidden")) return { status: 403, text: "Forbidden" };
      return { json: {} };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("github");
    await assert.rejects(manager.execute("github", "createIssue", {}), code("CONN_INVALID"));
    await assert.rejects(manager.execute("github", "getFile", { path: "../secret" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("github", "getFile", {}), code("CONN_INVALID"));
    await assert.rejects(manager.execute("github", "createOrUpdateFile", { path: "a.txt", content: "x", message: "" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("github", "createOrUpdateFile", { path: "a.txt", message: "m" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("github", "deleteRepo", null), code("CONN_OPERATION_UNKNOWN"));
    await assert.rejects(
      manager.execute("github", "getRepo", { repo: "forbidden" }),
      (error: unknown) => isNexusError(error, "CONN_EXECUTION_FAILED") && (error.details.status as number) === 403,
    );
    const failing = createConnectorManager();
    failing.register(createGitHubConnector({
      token: "ghp_x",
      fetchImpl: async () => { throw new Error("offline"); },
    }));
    await assert.rejects(failing.connect("github"), code("CONN_EXECUTION_FAILED"));
  });
});
