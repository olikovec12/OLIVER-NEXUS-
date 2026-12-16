import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, NexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  CloudFileManagerImpl,
  createCloudFileManager,
  type CloudFileTransport,
  type CloudRemoteEntry,
} from "../modules/storage/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

class FakeTransport implements CloudFileTransport {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>([""]);
  failNext: string | null = null;

  #check(): void {
    if (this.failNext !== null) {
      const message = this.failNext;
      this.failNext = null;
      throw new Error(message);
    }
  }

  #entry(path: string, isDirectory: boolean): CloudRemoteEntry {
    const segments = path.split("/");
    return {
      path: `/${path}`,
      name: segments[segments.length - 1] ?? "",
      isDirectory,
      size: isDirectory ? null : Buffer.byteLength(this.files.get(path) ?? "", "utf8"),
      lastModified: null,
    };
  }

  async list(path: string): Promise<CloudRemoteEntry[]> {
    this.#check();
    if (path !== "" && !this.dirs.has(path)) throw new NexusError("CLOUD_NOT_FOUND", `Missing folder ${path}`);
    const prefix = path === "" ? "" : `${path}/`;
    const result: CloudRemoteEntry[] = [];
    for (const dir of this.dirs) {
      if (dir !== "" && dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) result.push(this.#entry(dir, true));
    }
    for (const file of this.files.keys()) {
      if (file.startsWith(prefix) && !file.slice(prefix.length).includes("/")) result.push(this.#entry(file, false));
    }
    return result.sort((left, right) => left.path.localeCompare(right.path));
  }

  async stat(path: string): Promise<CloudRemoteEntry> {
    this.#check();
    if (this.files.has(path)) return this.#entry(path, false);
    if (this.dirs.has(path)) return this.#entry(path, true);
    throw new NexusError("CLOUD_NOT_FOUND", `Missing ${path}`);
  }

  async downloadFile(path: string): Promise<{ content: string; size: number }> {
    this.#check();
    const content = this.files.get(path);
    if (content === undefined) throw new NexusError("CLOUD_NOT_FOUND", `Missing file ${path}`);
    return { content, size: Buffer.byteLength(content, "utf8") };
  }

  #ensureParents(path: string): void {
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      this.dirs.add(parts.slice(0, index).join("/"));
    }
  }

  async uploadFile(path: string, content: string): Promise<{ created: boolean }> {
    this.#check();
    this.#ensureParents(path);
    const created = !this.files.has(path);
    this.files.set(path, content);
    return { created };
  }

  async createFolder(path: string): Promise<{ created: boolean }> {
    this.#check();
    this.#ensureParents(path);
    const created = !this.dirs.has(path);
    this.dirs.add(path);
    return { created };
  }

  async delete(path: string): Promise<void> {
    this.#check();
    if (this.files.delete(path)) return;
    if (this.dirs.delete(path)) {
      for (const file of [...this.files.keys()]) if (file.startsWith(`${path}/`)) this.files.delete(file);
      for (const dir of [...this.dirs]) if (dir.startsWith(`${path}/`)) this.dirs.delete(dir);
      return;
    }
    throw new NexusError("CLOUD_NOT_FOUND", `Missing ${path}`);
  }
}

function manager(transport: FakeTransport, rootPath = "OLIVER-NEXUS") {
  return createCloudFileManager({ transport, connectionId: "nextcloud-home", rootPath });
}

describe("storage: cloud files (Task 31)", () => {
  it("writes, reads, lists, stats and removes files inside the root folder", async () => {
    const transport = new FakeTransport();
    const files = manager(transport);
    assert.ok(files instanceof CloudFileManagerImpl);
    assert.equal(files.connectionId, "nextcloud-home");
    assert.equal(files.rootPath, "OLIVER-NEXUS");
    const written = await files.write("notes/readme.txt", "hello");
    assert.deepEqual(written, { path: "notes/readme.txt", created: true, size: 5 });
    assert.equal(transport.files.get("OLIVER-NEXUS/notes/readme.txt"), "hello");
    assert.deepEqual(await files.write("notes/readme.txt", "hello!", { contentType: "text/plain" }), {
      path: "notes/readme.txt",
      created: false,
      size: 6,
    });
    assert.deepEqual(await files.read("notes/readme.txt"), { path: "notes/readme.txt", content: "hello!", size: 6 });
    assert.deepEqual(await files.stat("notes/readme.txt"), {
      path: "/notes/readme.txt",
      name: "readme.txt",
      isDirectory: false,
      size: 6,
      lastModified: null,
    });
    assert.equal(await files.exists("notes/readme.txt"), true);
    assert.equal(await files.exists("notes/missing.txt"), false);
    assert.deepEqual(await files.mkdir("empty"), { path: "empty", created: true });
    assert.deepEqual(await files.mkdir("empty"), { path: "empty", created: false });
    assert.deepEqual((await files.list("")).map((entry) => entry.path), ["/empty", "/notes"]);
    assert.deepEqual((await files.list("notes")).map((entry) => entry.path), ["/notes/readme.txt"]);
    assert.deepEqual(await files.remove("notes/readme.txt"), { path: "notes/readme.txt", deleted: true });
    assert.equal(await files.exists("notes/readme.txt"), false);
    const root = manager(transport, "");
    await root.write("top.txt", "x");
    assert.equal(transport.files.get("top.txt"), "x");
    assert.deepEqual((await root.list()).map((entry) => entry.path), ["/OLIVER-NEXUS", "/top.txt"]);
  });

  it("rejects bad paths, content and options", async () => {
    const transport = new FakeTransport();
    const files = manager(transport);
    for (const bad of ["../x", "/abs", "a//b", "a/./b", "a\\b", "a\0b"]) {
      await assert.rejects(files.write(bad, "x"), code("CLOUD_INVALID"));
      await assert.rejects(files.read(bad), code("CLOUD_INVALID"));
      await assert.rejects(files.stat(bad), code("CLOUD_INVALID"));
      await assert.rejects(files.remove(bad), code("CLOUD_INVALID"));
      await assert.rejects(files.mkdir(bad), code("CLOUD_INVALID"));
    }
    await assert.rejects(files.write("", "x"), code("CLOUD_INVALID"));
    await assert.rejects(files.list("../x"), code("CLOUD_INVALID"));
    await assert.rejects(files.write("a.txt", 1 as never), code("CLOUD_INVALID"));
    await assert.rejects(files.write("a.txt", "x", null as never), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(files.write("a.txt", "x", { contentType: 1 as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudFileManager(null as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudFileManager([] as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudFileManager({ transport: {}, connectionId: "x" } as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudFileManager({ transport, connectionId: " " }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudFileManager({ transport, connectionId: "x", rootPath: "../bad" }), code("CLOUD_INVALID_OPTION"));
  });

  it("wraps transport failures", async () => {
    const transport = new FakeTransport();
    const files = manager(transport);
    transport.failNext = "network down";
    await assert.rejects(files.list(), code("CLOUD_REQUEST_FAILED"));
    transport.failNext = "network down";
    await assert.rejects(files.stat("a.txt"), code("CLOUD_REQUEST_FAILED"));
    transport.failNext = "network down";
    await assert.rejects(files.exists("a.txt"), code("CLOUD_REQUEST_FAILED"));
    transport.failNext = "disk full";
    await assert.rejects(files.write("a.txt", "x"), code("CLOUD_UPLOAD_FAILED"));
    transport.failNext = "timeout";
    await assert.rejects(files.read("a.txt"), code("CLOUD_DOWNLOAD_FAILED"));
    transport.failNext = "denied";
    await assert.rejects(files.mkdir("dir"), code("CLOUD_REQUEST_FAILED"));
    transport.failNext = "denied";
    await assert.rejects(files.remove("a.txt"), code("CLOUD_REQUEST_FAILED"));
    await assert.rejects(files.read("missing.txt"), code("CLOUD_NOT_FOUND"));
    await assert.rejects(files.stat("missing.txt"), code("CLOUD_NOT_FOUND"));
    await assert.rejects(files.remove("missing.txt"), code("CLOUD_NOT_FOUND"));
    const broken = new FakeTransport();
    broken.list = async () => "no" as never;
    await assert.rejects(manager(broken).list(), code("CLOUD_INVALID"));
    broken.downloadFile = async () => ({ content: 1 as never, size: 1 });
    await assert.rejects(manager(broken).read("a.txt"), code("CLOUD_INVALID"));
    broken.uploadFile = async () => ({ created: "yes" as never });
    await assert.rejects(manager(broken).write("a.txt", "x"), code("CLOUD_INVALID"));
    broken.createFolder = async () => null as never;
    await assert.rejects(manager(broken).mkdir("d"), code("CLOUD_INVALID"));
  });
});
