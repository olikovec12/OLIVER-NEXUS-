import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createMemorySink, isNexusError, Logger, NexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createDatabase, NexusDatabase } from "../modules/storage/database/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

describe("database: connection, schema and configuration", () => {
  let root: string;
  let dbPath: string;
  let memory: ReturnType<typeof createMemorySink>;
  let db: NexusDatabase;
  let now: Date;
  const clock = () => new Date(now);
  const tick = () => {
    now = new Date(now.getTime() + 1000);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-db-"));
    dbPath = join(root, "app.db");
    now = new Date("2026-01-01T00:00:00.000Z");
    memory = createMemorySink();
    db = createDatabase({ path: dbPath, clock, logger: new Logger({ level: "debug", sinks: [memory.sink] }) });
  });

  afterEach(() => {
    if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("manages connection lifecycle and initialization", () => {
    assert.equal(db.isOpen, false);
    assert.throws(() => db.config.get("x"), code("DB_NOT_OPEN"));
    assert.throws(() => db.close(), code("DB_NOT_OPEN"));
    assert.throws(() => db.migrate(), code("DB_NOT_OPEN"));
    db.open();
    assert.equal(db.isOpen, true);
    assert.throws(() => db.open(), code("DB_ALREADY_OPEN"));
    db.close();
    assert.equal(db.isOpen, false);
    const first = db.initialize();
    assert.deepEqual(first, { appliedVersions: [1], schemaVersion: 1 });
    assert.equal(db.isOpen, true);
    const second = db.initialize();
    assert.deepEqual(second, { appliedVersions: [], schemaVersion: 1 });
    assert.ok(memory.entries.some((entry) => entry.scope === "database" && entry.message.includes("initialized")));
  });

  it("creates missing parent directories and reports connection errors", () => {
    const nested = createDatabase({ path: join(root, "a", "b", "nested.db") });
    nested.initialize();
    assert.equal(nested.isOpen, true);
    nested.close();
    const broken = createDatabase({ path: root });
    assert.throws(() => broken.open(), code("DB_CONNECTION_FAILED"));
    assert.equal(broken.isOpen, false);
    writeFileSync(join(root, "file.txt"), "x");
    const underFile = createDatabase({ path: join(root, "file.txt", "app.db") });
    assert.throws(() => underFile.open(), code("DB_CONNECTION_FAILED"));
  });

  it("rejects invalid options", () => {
    assert.throws(() => createDatabase(null as never), code("DB_INVALID_OPTION"));
    assert.throws(() => createDatabase({ path: "" }), code("DB_INVALID_OPTION"));
    assert.throws(() => createDatabase({ path: "a\0b" }), code("DB_INVALID_OPTION"));
    assert.throws(() => createDatabase({ path: dbPath, logger: {} as never }), code("DB_INVALID_OPTION"));
    assert.throws(() => createDatabase({ path: dbPath, clock: "x" as never }), code("DB_INVALID_OPTION"));
    assert.throws(() => createDatabase({ path: dbPath, migrations: "x" as never }), code("DB_INVALID_OPTION"));
    assert.throws(
      () => createDatabase({ path: dbPath, migrations: [{ version: 1, name: "a", up() {}, down() {} }, { version: 1, name: "b", up() {}, down() {} }] }),
      code("DB_INVALID_OPTION"),
    );
    assert.throws(
      () => createDatabase({ path: dbPath, migrations: [{ version: 0, name: "a", up() {}, down() {} }] }),
      code("DB_INVALID_OPTION"),
    );
    assert.throws(
      () => createDatabase({ path: dbPath, migrations: [{ version: 1, name: " ", up() {}, down() {} }] }),
      code("DB_INVALID_OPTION"),
    );
    assert.throws(
      () => createDatabase({ path: dbPath, migrations: [{ version: 1, name: "a", up: "x" } as never] }),
      code("DB_INVALID_OPTION"),
    );
  });

  it("creates the schema with all required tables", () => {
    db.initialize();
    const tables = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .map((row) => row.name);
    for (const table of ["app_config", "file_metadata", "operation_history", "project_metadata", "projects", "schema_migrations"]) {
      assert.ok(tables.includes(table), `missing table ${table}`);
    }
    const projectColumns = db.all<{ name: string }>("PRAGMA table_info(projects)").map((row) => row.name);
    assert.deepEqual(projectColumns, [
      "id", "name", "type", "directory", "status", "created_at", "updated_at", "last_modified_at", "archived_at",
    ]);
    const fileColumns = db.all<{ name: string }>("PRAGMA table_info(file_metadata)").map((row) => row.name);
    assert.deepEqual(fileColumns, ["project_id", "path", "name", "extension", "size", "modified_at", "tracked_at"]);
    assert.equal(Number(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")?.foreign_keys), 1);
    assert.deepEqual(db.getAppliedMigrations(), [
      { version: 1, name: "initial_schema", appliedAt: "2026-01-01T00:00:00.000Z" },
    ]);
    assert.equal(db.getSchemaVersion(), 1);
    assert.deepEqual(db.getPendingMigrations(), []);
  });

  it("creates, reads, updates, deletes and searches configuration", () => {
    db.initialize();
    const set = db.config.set("app.name", "OLIVER");
    assert.equal(set.key, "app.name");
    assert.equal(set.value, "OLIVER");
    assert.equal(set.updatedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(db.config.get("app.name")?.value, "OLIVER");
    assert.equal(db.config.get("missing"), undefined);
    assert.throws(() => db.config.require("missing"), code("DB_NOT_FOUND"));
    tick();
    db.config.set("app.settings", { theme: "dark", nested: { list: [1, 2, true, null] } });
    db.config.set("feature.flags", ["a", "b"]);
    assert.deepEqual(db.config.get("app.settings")?.value, { theme: "dark", nested: { list: [1, 2, true, null] } });
    assert.deepEqual(db.config.get("feature.flags")?.value, ["a", "b"]);
    tick();
    const updated = db.config.set("app.name", "NEXUS");
    assert.equal(updated.value, "NEXUS");
    assert.equal(updated.updatedAt, "2026-01-01T00:00:02.000Z");
    assert.equal(db.config.count(), 3);
    assert.deepEqual(db.config.list().map((entry) => entry.key), ["app.name", "app.settings", "feature.flags"]);
    assert.deepEqual(db.config.list("app.").map((entry) => entry.key), ["app.name", "app.settings"]);
    assert.deepEqual(db.config.search("DARK").map((entry) => entry.key), ["app.settings"]);
    assert.deepEqual(db.config.search("feature").map((entry) => entry.key), ["feature.flags"]);
    assert.equal(db.config.search("").length, 3);
    assert.equal(db.config.search("nothing").length, 0);
    assert.equal(db.config.delete("feature.flags"), true);
    assert.equal(db.config.delete("feature.flags"), false);
    assert.equal(db.config.get("feature.flags"), undefined);
    assert.throws(() => db.config.set("", 1), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.set("x".repeat(256), 1), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.set(5 as never, 1), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.get(""), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.set("bad", undefined), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.set("bad", () => 1), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.set("bad", 1n), code("DB_INVALID_OPTION"));
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.throws(() => db.config.set("bad", circular), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.list(5 as never), code("DB_INVALID_OPTION"));
    assert.throws(() => db.config.search(5 as never), code("DB_INVALID_OPTION"));
  });

  it("reports corrupted stored JSON as invalid records", () => {
    db.initialize();
    db.config.set("key", "value");
    db.run("UPDATE app_config SET value = ? WHERE key = ?", ["{broken", "key"]);
    assert.throws(() => db.config.get("key"), code("DB_INVALID_RECORD"));
  });

  it("records, reads, searches and deletes operation history", () => {
    db.initialize();
    const first = db.history.record("project.create", "project", "p1", { name: "One" });
    tick();
    const second = db.history.record("project.open", "project", "p1");
    tick();
    const third = db.history.record("config.update", "config", "app.name", { old: "A", new: "B" });
    assert.equal(first.id, 1);
    assert.equal(second.id, 2);
    assert.equal(third.id, 3);
    assert.equal(first.createdAt, "2026-01-01T00:00:00.000Z");
    assert.equal(second.details, null);
    assert.deepEqual(third.details, { old: "A", new: "B" });
    assert.deepEqual(db.history.get(1), first);
    assert.equal(db.history.get(99), undefined);
    assert.throws(() => db.history.require(99), code("DB_NOT_FOUND"));
    assert.equal(db.history.count(), 3);
    assert.deepEqual(db.history.list().map((entry) => entry.id), [3, 2, 1]);
    assert.deepEqual(db.history.list({ entityType: "project" }).map((entry) => entry.id), [2, 1]);
    assert.deepEqual(db.history.list({ operation: "project.open" }).map((entry) => entry.id), [2]);
    assert.deepEqual(db.history.list({ entityId: "p1" }).map((entry) => entry.id), [2, 1]);
    assert.deepEqual(db.history.list({ text: "CONFIG" }).map((entry) => entry.id), [3]);
    assert.deepEqual(db.history.list({ text: "one" }).map((entry) => entry.id), [1]);
    assert.deepEqual(db.history.list({ limit: 1, offset: 1 }).map((entry) => entry.id), [2]);
    assert.deepEqual(db.history.search("project", { limit: 10 }).map((entry) => entry.id), [2, 1]);
    assert.equal(db.history.delete(2), true);
    assert.equal(db.history.delete(2), false);
    assert.equal(db.history.count(), 2);
    assert.equal(db.history.clear(), 2);
    assert.equal(db.history.count(), 0);
    assert.throws(() => db.history.record("", "project"), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.record("x", ""), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.record("x", "project", ""), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.record("x", "project", null, () => 1), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.get(0), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.get(1.5), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.list(null as never), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.list({ limit: 0 }), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.list({ offset: -1 }), code("DB_INVALID_OPTION"));
    assert.throws(() => db.history.search(5 as never), code("DB_INVALID_OPTION"));
  });

  it("maps SQLite constraint and syntax errors to consistent codes", () => {
    db.initialize();
    db.config.set("dup", 1);
    assert.throws(
      () => db.run("INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)", ["dup", "2", "now"]),
      code("DB_DUPLICATE"),
    );
    assert.throws(() => db.all("SELECT * FROM missing_table"), code("DB_QUERY_FAILED"));
    assert.throws(() => db.exec(""), code("DB_INVALID_OPTION"));
    assert.throws(
      () =>
        db.run(
          "INSERT INTO projects (id, name, type, directory, status, created_at, updated_at, last_modified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          ["p1", "x", "t", "d", "bad", "now", "now", "now"],
        ),
      code("DB_INVALID_RECORD"),
    );
    assert.throws(
      () => db.run("INSERT INTO project_metadata (project_id, key, value, updated_at) VALUES (?, ?, ?, ?)", ["missing", "k", "v", "now"]),
      code("DB_INVALID_RECORD"),
    );
  });

  it("commits, rolls back and nests transactions safely", () => {
    db.initialize();
    const result = db.transaction((database) => {
      database.config.set("committed", true);
      return "value";
    });
    assert.equal(result, "value");
    assert.equal(db.config.get("committed")?.value, true);

    assert.throws(
      () =>
        db.transaction((database) => {
          database.config.set("rolled-back", true);
          throw new Error("boom");
        }),
      (error: unknown) => isNexusError(error, "DB_TRANSACTION_FAILED") && String((error as NexusError).cause).includes("boom"),
    );
    assert.equal(db.config.get("rolled-back"), undefined);

    assert.throws(
      () =>
        db.transaction((database) => {
          database.config.set("inner-rolled-back", true);
          throw new NexusError("DB_INVALID_OPTION", "custom");
        }),
      code("DB_INVALID_OPTION"),
    );
    assert.equal(db.config.get("inner-rolled-back"), undefined);

    db.transaction((database) => {
      database.config.set("outer", 1);
      try {
        database.transaction((inner) => {
          inner.config.set("inner", 2);
          throw new Error("inner failure");
        });
      } catch {
        // The inner savepoint rolls back, the outer transaction continues.
      }
      database.transaction((inner) => {
        inner.config.set("inner-kept", 3);
      });
    });
    assert.equal(db.config.get("outer")?.value, 1);
    assert.equal(db.config.get("inner"), undefined);
    assert.equal(db.config.get("inner-kept")?.value, 3);

    assert.throws(
      () =>
        db.transaction((database) => {
          database.config.set("outer-fail", 1);
          database.transaction((inner) => {
            inner.config.set("inner-fail", 2);
            throw new Error("stop");
          });
        }),
      code("DB_TRANSACTION_FAILED"),
    );
    assert.equal(db.config.get("outer-fail"), undefined);
    assert.equal(db.config.get("inner-fail"), undefined);

    assert.throws(
      () =>
        db.transaction((database) => {
          database.config.set("async", 1);
          return Promise.resolve("no") as never;
        }),
      code("DB_TRANSACTION_FAILED"),
    );
    assert.equal(db.config.get("async"), undefined);
    assert.throws(() => db.transaction(null as never), code("DB_INVALID_OPTION"));
    db.close();
    assert.throws(() => db.transaction(() => 1), code("DB_NOT_OPEN"));
  });
});
