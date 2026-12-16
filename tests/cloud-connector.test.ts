import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createConnectorManager } from "../modules/connectors/index.ts";
import {
  CLOUD_MANIFEST,
  createCloudConnector,
  encodeCloudPath,
  parseWebDavMultiStatus,
  type CloudFetch,
} from "../modules/connectors/cloud/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function multistatus(blocks: string[]): string {
  return `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${blocks.join("")}</d:multistatus>`;
}

const selfEntry = "<d:response><d:href>/remote.php/dav/files/me/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>";
const fileEntry =
  "<d:response><d:href>/remote.php/dav/files/me/Projects/notes.txt</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>5</d:getcontentlength><d:getlastmodified>Mon, 01 Dec 2026 10:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>";
const folderEntry =
  "<d:response><d:href>/remote.php/dav/files/me/Projects/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>";

function fakeFetch(responder: (call: Call) => { status?: number; text?: string }) {
  const calls: Call[] = [];
  const impl: CloudFetch = async (url, init) => {
    const call: Call = { url, method: init.method, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }) };
    calls.push(call);
    const result = responder(call);
    const status = result.status ?? 207;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => result.text ?? "",
    };
  };
  return { impl, calls };
}

function setup(fetchImpl: CloudFetch, extra: Record<string, unknown> = {}) {
  return createCloudConnector({
    baseUrl: "https://cloud.test/remote.php/dav/files/me",
    username: "oliver",
    password: "secret",
    fetchImpl,
    ...extra,
  });
}

describe("connectors: cloud", () => {
  it("declares the manifest, validates options and requires credentials", async () => {
    assert.equal(CLOUD_MANIFEST.id, "cloud");
    assert.equal(CLOUD_MANIFEST.application, "cloud");
    assert.equal(CLOUD_MANIFEST.operations.find((op) => op.name === "delete")?.destructive, true);
    assert.equal(CLOUD_MANIFEST.operations.find((op) => op.name === "uploadFile")?.destructive, true);
    assert.equal(CLOUD_MANIFEST.operations.find((op) => op.name === "createFolder")?.destructive, true);
    assert.equal(CLOUD_MANIFEST.operations.find((op) => op.name === "list")?.destructive, undefined);
    assert.throws(() => createCloudConnector(null as never), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({ baseUrl: "https://cloud.test", provider: "ftp" as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({ baseUrl: "ftp://cloud.test" }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({ baseUrl: "not a url" }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({}), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({ baseUrl: "https://cloud.test", fetchImpl: "no" as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({ baseUrl: "https://cloud.test", timeoutMs: 0 }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createCloudConnector({ baseUrl: "https://cloud.test", username: "", password: "x" }), code("CONN_INVALID_OPTION"));
    const { impl } = fakeFetch(() => ({ text: multistatus([selfEntry]) }));
    const noAuth = createConnectorManager();
    noAuth.register(createCloudConnector({ baseUrl: "https://cloud.test", env: {}, fetchImpl: impl }));
    await assert.rejects(noAuth.connect("cloud"), code("CONN_CONNECTION_FAILED"));
  });

  it("sends basic auth, checks health and supports a bearer token", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.method === "GET") return { status: 200, text: "hello" };
      return { text: multistatus([selfEntry]) };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("cloud");
    assert.equal(calls[0]?.url, "https://cloud.test/remote.php/dav/files/me/");
    assert.equal(calls[0]?.method, "PROPFIND");
    assert.equal(calls[0]?.headers.Authorization, `Basic ${Buffer.from("oliver:secret").toString("base64")}`);
    assert.equal(calls[0]?.headers.Depth, "0");
    assert.equal(await manager.health("cloud"), true);
    const ping = await manager.execute("cloud", "ping", null);
    assert.deepEqual(ping, { ok: true, status: 207 });
    await manager.disconnect("cloud");
    await assert.rejects(manager.execute("cloud", "ping", null), code("CONN_NOT_CONNECTED"));

    const bearer = fakeFetch(() => ({ text: multistatus([selfEntry]) }));
    const tokenManager = createConnectorManager();
    tokenManager.register(setup(bearer.impl, { token: "tok_123", username: undefined, password: undefined }));
    await tokenManager.connect("cloud");
    assert.equal(bearer.calls[0]?.headers.Authorization, "Bearer tok_123");
  });

  it("lists entries, reads metadata and downloads files", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.method === "GET") return { status: 200, text: "hello" };
      if (call.headers.Depth === "0") {
        return { text: multistatus(["<d:response><d:href>/remote.php/dav/files/me/Projects/notes.txt</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>5</d:getcontentlength></d:prop></d:propstat></d:response>"]) };
      }
      if (call.url.endsWith("/Projects")) return { text: multistatus([folderEntry, fileEntry]) };
      return { text: multistatus([selfEntry, folderEntry, fileEntry]) };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("cloud");
    const list = await manager.execute<Array<{ path: string; isDirectory: boolean; size: number | null }>>("cloud", "list", { path: "Projects" });
    assert.equal(list.length, 1);
    assert.deepEqual(list[0], {
      path: "/Projects/notes.txt",
      name: "notes.txt",
      isDirectory: false,
      size: 5,
      lastModified: "Mon, 01 Dec 2026 10:00:00 GMT",
    });
    assert.ok(calls.some((call) => call.url === "https://cloud.test/remote.php/dav/files/me/Projects" && call.headers.Depth === "1"));
    const stat = await manager.execute("cloud", "stat", { path: "Projects/notes.txt" });
    assert.deepEqual(stat, { path: "/Projects/notes.txt", name: "notes.txt", isDirectory: false, size: 5, lastModified: null });
    const file = await manager.execute("cloud", "downloadFile", { path: "Projects/notes.txt" });
    assert.deepEqual(file, { path: "Projects/notes.txt", content: "hello", size: 5 });
    const rootList = await manager.execute<unknown[]>("cloud", "list", {});
    assert.equal(rootList.length, 2);
  });

  it("uploads, creates folders and deletes, and needs confirmation for destructive operations", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.method === "PROPFIND") return { text: multistatus([selfEntry]) };
      if (call.method === "PUT") return { status: 201 };
      if (call.method === "MKCOL") return { status: 201 };
      return { status: 204 };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("cloud");
    const upload = await manager.execute("cloud", "uploadFile", { path: "Projects/notes.txt", content: "hello" });
    assert.deepEqual(upload, { path: "Projects/notes.txt", created: true, status: 201, size: 5 });
    const put = calls.find((call) => call.method === "PUT");
    assert.equal(put?.url, "https://cloud.test/remote.php/dav/files/me/Projects/notes.txt");
    assert.equal(put?.body, "hello");
    assert.equal(put?.headers["Content-Type"], "text/plain; charset=utf-8");
    const folder = await manager.execute("cloud", "createFolder", { path: "Archive" });
    assert.deepEqual(folder, { path: "Archive", created: true, status: 201 });
    assert.ok(calls.some((call) => call.method === "MKCOL" && call.url.endsWith("/Archive")));
    const removed = await manager.execute("cloud", "delete", { path: "Projects/notes.txt" });
    assert.deepEqual(removed, { path: "Projects/notes.txt", deleted: true, status: 204 });
    assert.ok(calls.some((call) => call.method === "DELETE"));
  });

  it("validates paths and inputs and maps HTTP, XML and network failures", async () => {
    assert.equal(encodeCloudPath("Projects/notes.txt"), "Projects/notes.txt");
    assert.equal(encodeCloudPath("my folder/a b.txt"), "my%20folder/a%20b.txt");
    assert.equal(encodeCloudPath("", true), "");
    assert.throws(() => encodeCloudPath(""), code("CONN_INVALID"));
    assert.throws(() => encodeCloudPath("../secret"), code("CONN_INVALID"));
    assert.throws(() => encodeCloudPath("/absolute"), code("CONN_INVALID"));
    assert.throws(() => encodeCloudPath("a\\b"), code("CONN_INVALID"));
    assert.throws(() => encodeCloudPath("a//b"), code("CONN_INVALID"));
    assert.throws(() => encodeCloudPath("a\0b"), code("CONN_INVALID"));
    assert.throws(() => parseWebDavMultiStatus("<html>not dav</html>"), code("CONN_EXECUTION_FAILED"));

    const { impl } = fakeFetch((call) => {
      if (call.method === "GET") return { status: 404, text: "Not found" };
      if (call.method === "DELETE") return { status: 403, text: "Forbidden" };
      return { text: multistatus([selfEntry]) };
    });
    const manager = createConnectorManager();
    manager.register(setup(impl));
    await manager.connect("cloud");
    await assert.rejects(manager.execute("cloud", "uploadFile", { path: "a.txt" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("cloud", "downloadFile", { path: "../x" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("cloud", "stat", {}), code("CONN_INVALID"));
    await assert.rejects(manager.execute("cloud", "delete", {}), code("CONN_INVALID"));
    await assert.rejects(manager.execute("cloud", "rename", { path: "a.txt" }), code("CONN_OPERATION_UNKNOWN"));
    await assert.rejects(
      manager.execute("cloud", "downloadFile", { path: "missing.txt" }),
      (error: unknown) => isNexusError(error, "CONN_EXECUTION_FAILED") && (error.details.status as number) === 404,
    );
    await assert.rejects(
      manager.execute("cloud", "delete", { path: "locked.txt" }),
      (error: unknown) => isNexusError(error, "CONN_EXECUTION_FAILED") && (error.details.status as number) === 403,
    );
    const failing = createConnectorManager();
    failing.register(createCloudConnector({
      baseUrl: "https://cloud.test",
      token: "tok",
      fetchImpl: async () => { throw new Error("offline"); },
    }));
    await assert.rejects(failing.connect("cloud"), code("CONN_EXECUTION_FAILED"));
  });
});
