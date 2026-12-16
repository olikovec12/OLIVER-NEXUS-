import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, NexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  createCloudFileManager,
  listRemoteFiles,
  planSync,
  syncCloudFolder,
  type CloudFileTransport,
  type CloudRemoteEntry,
  type SyncLocalStore,
} from "../modules/storage/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

class FakeTransport implements CloudFileTransport {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>([""]);
  failList = false;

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

  #ensureParents(path: string): void {
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) this.dirs.add(parts.slice(0, index).join("/"));
  }

  async list(path: string): Promise<CloudRemoteEntry[]> {
    if (this.failList) throw new Error("network down");
    const allDirs = new Set(this.dirs);
    for (const file of this.files.keys()) {
      const parts = file.split("/");
      for (let index = 1; index < parts.length; index += 1) allDirs.add(parts.slice(0, index).join("/"));
    }
    if (path !== "" && !allDirs.has(path)) throw new NexusError("CLOUD_NOT_FOUND", `Missing folder ${path}`);
    const prefix = path === "" ? "" : `${path}/`;
    const result: CloudRemoteEntry[] = [];
    for (const dir of allDirs) {
      if (dir !== "" && dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) result.push(this.#entry(dir, true));
    }
    for (const file of this.files.keys()) {
      if (file.startsWith(prefix) && !file.slice(prefix.length).includes("/")) result.push(this.#entry(file, false));
    }
    return result.sort((left, right) => left.path.localeCompare(right.path));
  }

  async stat(path: string): Promise<CloudRemoteEntry> {
    if (this.files.has(path)) return this.#entry(path, false);
    if (this.dirs.has(path)) return this.#entry(path, true);
    throw new NexusError("CLOUD_NOT_FOUND", `Missing ${path}`);
  }

  async downloadFile(path: string): Promise<{ content: string; size: number }> {
    const content = this.files.get(path);
    if (content === undefined) throw new NexusError("CLOUD_NOT_FOUND", `Missing file ${path}`);
    return { content, size: Buffer.byteLength(content, "utf8") };
  }

  async uploadFile(path: string, content: string): Promise<{ created: boolean }> {
    this.#ensureParents(path);
    const created = !this.files.has(path);
    this.files.set(path, content);
    return { created };
  }

  async createFolder(path: string): Promise<{ created: boolean }> {
    this.#ensureParents(path);
    const created = !this.dirs.has(path);
    this.dirs.add(path);
    return { created };
  }

  async delete(path: string): Promise<void> {
    if (this.files.delete(path)) return;
    if (this.dirs.delete(path)) return;
    throw new NexusError("CLOUD_NOT_FOUND", `Missing ${path}`);
  }
}

function localStore(initial: Record<string, string> = {}): SyncLocalStore & { files: Map<string, string>; failList: boolean } {
  const files = new Map(Object.entries(initial));
  return {
    files,
    failList: false,
    async listFiles() {
      if (this.failList) throw new Error("disk error");
      return new Map(files);
    },
    async writeFile(path: string, content: string) {
      files.set(path, content);
    },
  };
}

describe("storage: synchronization (Task 32)", () => {
  it("plans uploads, downloads, unchanged files and conflicts", () => {
    const local = new Map([
      ["a.txt", "local-a"],
      ["b.txt", "same"],
      ["d.txt", "local-d"],
    ]);
    const remote = new Map([
      ["b.txt", "same"],
      ["c.txt", "remote-c"],
      ["d.txt", "remote-d"],
    ]);
    assert.deepEqual(planSync(local, remote), {
      upload: ["a.txt"],
      download: ["c.txt"],
      unchanged: ["b.txt"],
      conflicts: ["d.txt"],
    });
    assert.deepEqual(planSync(local, remote, "local-wins"), {
      upload: ["a.txt", "d.txt"],
      download: ["c.txt"],
      unchanged: ["b.txt"],
      conflicts: [],
    });
    assert.deepEqual(planSync(local, remote, "remote-wins"), {
      upload: ["a.txt"],
      download: ["c.txt", "d.txt"],
      unchanged: ["b.txt"],
      conflicts: [],
    });
    assert.deepEqual(planSync(new Map(), new Map()), { upload: [], download: [], unchanged: [], conflicts: [] });
    assert.throws(() => planSync(local, remote, "bad" as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => planSync(null as never, remote), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => planSync(local, {} as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => planSync(new Map([["../x", "a"]]), new Map()), code("CLOUD_INVALID"));
    assert.throws(() => planSync(new Map([["/abs", "a"]]), new Map()), code("CLOUD_INVALID"));
    assert.throws(() => planSync(new Map([["a.txt", 1 as never]]), new Map()), code("CLOUD_INVALID"));
  });

  it("synchronizes a folder in both directions", async () => {
    const transport = new FakeTransport();
    transport.files.set("OLIVER-NEXUS/b.txt", "same");
    transport.files.set("OLIVER-NEXUS/sub/c.txt", "remote-c");
    const remote = createCloudFileManager({ transport, connectionId: "cloud", rootPath: "OLIVER-NEXUS" });
    const local = localStore({ "a.txt": "local-a", "b.txt": "same" });
    assert.deepEqual([...(await listRemoteFiles(remote)).entries()], [
      ["b.txt", "same"],
      ["sub/c.txt", "remote-c"],
    ]);
    const result = await syncCloudFolder({ local, remote });
    assert.deepEqual(result, { uploaded: ["a.txt"], downloaded: ["sub/c.txt"], unchanged: ["b.txt"], conflicts: [] });
    assert.equal(transport.files.get("OLIVER-NEXUS/a.txt"), "local-a");
    assert.equal(local.files.get("sub/c.txt"), "remote-c");
    const again = await syncCloudFolder({ local, remote });
    assert.deepEqual(again, { uploaded: [], downloaded: [], unchanged: ["a.txt", "b.txt", "sub/c.txt"], conflicts: [] });
  });

  it("stops on conflicts and applies the chosen strategy", async () => {
    const transport = new FakeTransport();
    transport.files.set("OLIVER-NEXUS/shared.txt", "remote");
    const remote = createCloudFileManager({ transport, connectionId: "cloud", rootPath: "OLIVER-NEXUS" });
    const local = localStore({ "shared.txt": "local" });
    await assert.rejects(syncCloudFolder({ local, remote }), (error: unknown) => {
      assert.equal(isNexusError(error, "CLOUD_CONFLICT"), true);
      assert.deepEqual((error as { details?: Record<string, unknown> }).details?.conflicts, ["shared.txt"]);
      return true;
    });
    assert.equal(transport.files.get("OLIVER-NEXUS/shared.txt"), "remote");
    assert.equal(local.files.get("shared.txt"), "local");
    const localWins = await syncCloudFolder({ local, remote, strategy: "local-wins" });
    assert.deepEqual(localWins.uploaded, ["shared.txt"]);
    assert.equal(transport.files.get("OLIVER-NEXUS/shared.txt"), "local");
    transport.files.set("OLIVER-NEXUS/shared.txt", "remote-2");
    const remoteWins = await syncCloudFolder({ local, remote, strategy: "remote-wins" });
    assert.deepEqual(remoteWins.downloaded, ["shared.txt"]);
    assert.equal(local.files.get("shared.txt"), "remote-2");
  });

  it("validates options and wraps failures", async () => {
    const transport = new FakeTransport();
    const remote = createCloudFileManager({ transport, connectionId: "cloud", rootPath: "OLIVER-NEXUS" });
    const local = localStore();
    await assert.rejects(syncCloudFolder(null as never), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(syncCloudFolder([] as never), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(syncCloudFolder({ local, remote, strategy: "bad" as never }), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(syncCloudFolder({ local: {} as never, remote }), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(syncCloudFolder({ local, remote: {} as never }), code("CLOUD_INVALID_OPTION"));
    local.failList = true;
    await assert.rejects(syncCloudFolder({ local, remote }), code("CLOUD_SYNC_FAILED"));
    local.failList = false;
    transport.failList = true;
    await assert.rejects(syncCloudFolder({ local, remote }), code("CLOUD_SYNC_FAILED"));
    transport.failList = false;
    const brokenLocal: SyncLocalStore = {
      listFiles: async () => new Map([["x.txt", "x"]]),
      writeFile: async () => {
        throw new Error("read-only disk");
      },
    };
    transport.files.set("OLIVER-NEXUS/y.txt", "y");
    await assert.rejects(syncCloudFolder({ local: brokenLocal, remote }), code("CLOUD_SYNC_FAILED"));
  });
});
