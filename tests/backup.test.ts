import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  BackupManagerImpl,
  createBackupManager,
  createInMemoryBackupStore,
  InMemoryBackupStore,
  type BackupSource,
  type BackupTarget,
} from "../modules/storage/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

describe("storage: backup (Task 33)", () => {
  it("creates, lists, restores and deletes backups", async () => {
    const store = createInMemoryBackupStore();
    assert.ok(store instanceof InMemoryBackupStore);
    let tick = 0;
    const clock = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++));
    const manager = createBackupManager({ store, clock });
    assert.ok(manager instanceof BackupManagerImpl);
    const source: BackupSource = {
      async listFiles() {
        return new Map([
          ["a.txt", "alpha"],
          ["sub/b.txt", "beta"],
        ]);
      },
    };
    const manifest = await manager.create({ source, name: "First backup", note: "initial" });
    assert.equal(manifest.id, "backup-1");
    assert.equal(manifest.name, "First backup");
    assert.equal(manifest.note, "initial");
    assert.equal(manifest.createdAt, "2026-01-01T00:00:00.000Z");
    assert.equal(manifest.size, Buffer.byteLength("alpha", "utf8") + Buffer.byteLength("beta", "utf8"));
    assert.deepEqual(manifest.files, [
      { path: "a.txt", content: "alpha" },
      { path: "sub/b.txt", content: "beta" },
    ]);
    assert.equal(Object.isFrozen(manifest), true);
    const second = await manager.create({ source });
    assert.equal(second.id, "backup-2");
    assert.equal(second.name, "Backup 2026-01-01T00:00:01.000Z");
    const listed = await manager.list();
    assert.deepEqual(listed.map((item) => item.id), ["backup-2", "backup-1"]);
    assert.equal((await manager.get("backup-1")).id, "backup-1");
    const targetFiles = new Map<string, string>();
    const target: BackupTarget = {
      async writeFile(path, content) {
        targetFiles.set(path, content);
      },
    };
    const restored = await manager.restore("backup-1", { target });
    assert.deepEqual(restored, { id: "backup-1", restored: ["a.txt", "sub/b.txt"] });
    assert.equal(targetFiles.get("a.txt"), "alpha");
    assert.equal(targetFiles.get("sub/b.txt"), "beta");
    await manager.delete("backup-1");
    await assert.rejects(manager.get("backup-1"), code("CLOUD_NOT_FOUND"));
    assert.deepEqual((await manager.list()).map((item) => item.id), ["backup-2"]);
  });

  it("validates options and wraps failures", async () => {
    const store = createInMemoryBackupStore();
    assert.throws(() => createBackupManager(null as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createBackupManager([] as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createBackupManager({ store: null as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createBackupManager({ store, clock: 1 as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createBackupManager({ store, idPrefix: " " }), code("CLOUD_INVALID_OPTION"));
    const manager = createBackupManager({ store });
    await assert.rejects(manager.create(null as never), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(manager.create({ source: {} as never }), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(manager.create({ source: { listFiles: async () => new Map() }, name: " " }), code("CLOUD_INVALID"));
    await assert.rejects(manager.create({ source: { listFiles: async () => new Map() }, note: 1 as never }), code("CLOUD_INVALID"));
    await assert.rejects(manager.create({ source: { listFiles: async () => "no" as never } }), code("CLOUD_INVALID"));
    const badSource: BackupSource = {
      async listFiles() {
        return new Map([["../x", "a"]]);
      },
    };
    await assert.rejects(manager.create({ source: badSource }), code("CLOUD_INVALID"));
    const scanFail: BackupSource = {
      async listFiles() {
        throw new Error("disk error");
      },
    };
    await assert.rejects(manager.create({ source: scanFail }), code("CLOUD_BACKUP_FAILED"));
    const saveFailStore = {
      async save() {
        throw new Error("write error");
      },
      async load() {
        return null;
      },
      async list() {
        return [];
      },
      async delete() {},
    };
    const failingManager = createBackupManager({ store: saveFailStore });
    await assert.rejects(failingManager.create({ source: { listFiles: async () => new Map([["a.txt", "a"]]) } }), code("CLOUD_BACKUP_FAILED"));
    const loadFailStore = {
      async save() {},
      async load() {
        throw new Error("read error");
      },
      async list() {
        return [];
      },
      async delete() {},
    };
    const loadManager = createBackupManager({ store: loadFailStore });
    await assert.rejects(loadManager.get("missing"), code("CLOUD_BACKUP_FAILED"));
    const listFailStore = {
      async save() {},
      async load() {
        return null;
      },
      async list() {
        throw new Error("list error");
      },
      async delete() {},
    };
    await assert.rejects(createBackupManager({ store: listFailStore }).list(), code("CLOUD_BACKUP_FAILED"));
    await assert.rejects(manager.get(""), code("CLOUD_INVALID"));
    await assert.rejects(manager.get("missing"), code("CLOUD_NOT_FOUND"));
    await assert.rejects(manager.restore("missing", { target: { writeFile: async () => {} } }), code("CLOUD_NOT_FOUND"));
    await assert.rejects(manager.restore("missing2", null as never), code("CLOUD_INVALID_OPTION"));
    await assert.rejects(manager.restore("missing3", { target: {} as never }), code("CLOUD_INVALID_OPTION"));
    const targetFail: BackupTarget = {
      async writeFile() {
        throw new Error("target error");
      },
    };
    const latest = await manager.create({ source: { listFiles: async () => new Map([["z.txt", "z"]]) } });
    await assert.rejects(manager.restore(latest.id, { target: targetFail }), code("CLOUD_RESTORE_FAILED"));
    const deleteFailStore = {
      async save() {},
      async load() {
        return { id: "x", name: "x", createdAt: "2026-01-01T00:00:00.000Z", files: [], size: 0 };
      },
      async list() {
        return [];
      },
      async delete() {
        throw new Error("delete error");
      },
    };
    const deleteManager = createBackupManager({ store: deleteFailStore });
    await assert.rejects(deleteManager.delete("x"), code("CLOUD_BACKUP_FAILED"));
  });
});
