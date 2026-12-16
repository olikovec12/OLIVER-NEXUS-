import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createDatabase, DEFAULT_MIGRATIONS, NexusDatabase, type Migration } from "../modules/storage/database/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

const tagsMigration: Migration = {
  version: 2,
  name: "add_tags",
  up(db) {
    db.exec("CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL);");
    db.run("INSERT INTO tags (label) VALUES (?)", ["seed"]);
  },
  down(db) {
    db.exec("DROP TABLE tags;");
  },
};

describe("database: migrations", () => {
  let root: string;
  let dbPath: string;
  let openDbs: NexusDatabase[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-mig-"));
    dbPath = join(root, "app.db");
    openDbs = [];
  });

  afterEach(() => {
    for (const db of openDbs) if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const create = (migrations?: readonly Migration[], path = dbPath) => {
    const db = migrations === undefined ? createDatabase({ path }) : createDatabase({ path, migrations });
    openDbs.push(db);
    return db;
  };

  it("applies pending migrations once and tracks versions", () => {
    const migrations: Migration[] = [...DEFAULT_MIGRATIONS, tagsMigration];
    const db = create(migrations);
    assert.deepEqual(db.initialize(), { appliedVersions: [1, 2], schemaVersion: 2 });
    assert.deepEqual(db.migrate(), []);
    assert.equal(db.getSchemaVersion(), 2);
    assert.deepEqual(db.getAppliedMigrations().map((entry) => entry.version), [1, 2]);
    assert.equal(db.get<{ label: string }>("SELECT label FROM tags WHERE id = 1")?.label, "seed");
    assert.deepEqual(db.getPendingMigrations(), []);
    db.close();

    const reopened = create(migrations);
    assert.deepEqual(reopened.initialize(), { appliedVersions: [], schemaVersion: 2 });
    assert.equal(reopened.get<{ label: string }>("SELECT label FROM tags WHERE id = 1")?.label, "seed");
  });

  it("applies a new migration to an existing database", () => {
    const first = create();
    first.initialize();
    first.config.set("keep", "yes");
    first.close();
    const second = create([...DEFAULT_MIGRATIONS, tagsMigration]);
    assert.deepEqual(second.initialize(), { appliedVersions: [2], schemaVersion: 2 });
    assert.equal(second.config.get("keep")?.value, "yes");
  });

  it("rolls back migrations in descending order and can migrate again", () => {
    const migrations: Migration[] = [...DEFAULT_MIGRATIONS, tagsMigration];
    const db = create(migrations);
    db.initialize();
    assert.deepEqual(db.rollbackMigration(5), []);
    assert.deepEqual(db.rollbackMigration(1), [2]);
    assert.equal(db.getSchemaVersion(), 1);
    assert.equal(db.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tags'"), undefined);
    assert.equal(db.getPendingMigrations().map((migration) => migration.version).join(","), "2");
    assert.deepEqual(db.rollbackMigration(0), [1]);
    assert.equal(db.getSchemaVersion(), 0);
    assert.equal(db.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'"), undefined);
    assert.throws(() => db.config.get("x"), code("DB_QUERY_FAILED"));
    assert.deepEqual(db.migrate(), [1, 2]);
    assert.equal(db.getSchemaVersion(), 2);
    assert.equal(db.get<{ label: string }>("SELECT label FROM tags WHERE id = 1")?.label, "seed");
    assert.throws(() => db.rollbackMigration(-1), code("DB_INVALID_OPTION"));
    assert.throws(() => db.rollbackMigration(1.5), code("DB_INVALID_OPTION"));
    assert.throws(() => db.rollbackMigration("1" as never), code("DB_INVALID_OPTION"));
  });

  it("fails safely when a migration up or down function throws", () => {
    const failingUp: Migration = {
      version: 2,
      name: "broken_up",
      up(db) {
        db.exec("CREATE TABLE partial (id INTEGER PRIMARY KEY);");
        throw new Error("up failed");
      },
      down(db) {
        db.exec("DROP TABLE partial;");
      },
    };
    const db = create([...DEFAULT_MIGRATIONS, failingUp]);
    assert.throws(
      () => db.initialize(),
      (error: unknown) =>
        isNexusError(error, "DB_MIGRATION_FAILED") &&
        (error as { details?: Record<string, unknown> }).details?.["version"] === 2,
    );
    assert.equal(db.isOpen, true);
    assert.equal(db.getSchemaVersion(), 1);
    assert.equal(db.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial'"), undefined);

    const failingDown: Migration = {
      version: 2,
      name: "broken_down",
      up(db) {
        db.exec("CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL);");
      },
      down(db) {
        db.exec("DROP TABLE tags;");
        throw new Error("down failed");
      },
    };
    const second = create([...DEFAULT_MIGRATIONS, failingDown], join(root, "second.db"));
    second.initialize();
    assert.throws(() => second.rollbackMigration(1), code("DB_MIGRATION_FAILED"));
    assert.equal(second.getSchemaVersion(), 2);
    assert.notEqual(second.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tags'"), undefined);
  });

  it("fails when an applied migration has no definition", () => {
    const db = create([...DEFAULT_MIGRATIONS, tagsMigration]);
    db.initialize();
    db.close();
    const withoutDefinition = create(DEFAULT_MIGRATIONS);
    withoutDefinition.open();
    assert.throws(() => withoutDefinition.rollbackMigration(0), code("DB_MIGRATION_FAILED"));
    assert.equal(withoutDefinition.getSchemaVersion(), 2);
  });
});

describe("database: reliability", () => {
  let root: string;
  let dbPath: string;
  let openDbs: NexusDatabase[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-rel-"));
    dbPath = join(root, "app.db");
    openDbs = [];
  });

  afterEach(() => {
    for (const db of openDbs) if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const create = (path = dbPath) => {
    const db = createDatabase({ path });
    openDbs.push(db);
    return db;
  };

  it("checks database integrity including foreign key violations", () => {
    const db = create();
    assert.throws(() => db.checkIntegrity(), code("DB_NOT_OPEN"));
    db.initialize();
    const clean = db.checkIntegrity();
    assert.equal(clean.ok, true);
    assert.deepEqual(clean.messages, ["ok"]);
    assert.equal(Number.isNaN(Date.parse(clean.checkedAt)), false);
    db.exec("PRAGMA foreign_keys = OFF");
    db.run("INSERT INTO project_metadata (project_id, key, value, updated_at) VALUES (?, ?, ?, ?)", [
      "missing",
      "k",
      "1",
      "2026-01-01T00:00:00.000Z",
    ]);
    db.exec("PRAGMA foreign_keys = ON");
    const dirty = db.checkIntegrity();
    assert.equal(dirty.ok, false);
    assert.ok(dirty.messages.some((message) => message.startsWith("foreign_key_violation")));
  });

  it("creates backups and restores them while open or closed", () => {
    const db = create();
    db.initialize();
    db.config.set("setting", "original");
    db.config.set("other", 1);
    const backupDir = join(root, "backups");
    const backupPath = join(backupDir, "snapshot.db");
    const info = db.backup(backupPath);
    assert.equal(info.path, backupPath);
    assert.equal(info.size > 0, true);
    assert.equal(existsSync(backupPath), true);
    assert.equal(Number.isNaN(Date.parse(info.createdAt)), false);
    assert.throws(() => db.backup(backupPath), code("DB_BACKUP_FAILED"));

    db.config.set("setting", "changed");
    db.config.set("added", true);
    db.config.delete("other");
    db.restore(backupPath);
    assert.equal(db.isOpen, true);
    assert.equal(db.config.get("setting")?.value, "original");
    assert.equal(db.config.get("other")?.value, 1);
    assert.equal(db.config.get("added"), undefined);
    assert.equal(db.checkIntegrity().ok, true);
  });

  it("restores a backup when the database is closed", () => {
    const db = create();
    db.initialize();
    db.config.set("a", 1);
    const info = db.backup(join(root, "closed-backup.db"));
    db.config.set("a", 2);
    db.close();
    db.restore(info.path);
    assert.equal(db.isOpen, false);
    db.open();
    assert.equal(db.config.get("a")?.value, 1);
  });

  it("rejects backups of in-memory and closed databases", () => {
    const memory = create(":memory:");
    memory.initialize();
    assert.throws(() => memory.backup(join(root, "x.db")), code("DB_INVALID_OPTION"));
    assert.throws(() => memory.restore(join(root, "x.db")), code("DB_INVALID_OPTION"));

    const db = create();
    assert.throws(() => db.backup(join(root, "closed.db")), code("DB_NOT_OPEN"));
  });

  it("restores a backup even when the database is closed", () => {
    const db = create();
    db.initialize();
    db.config.set("a", 1);
    const backup = db.backup(join(root, "b.db"));
    db.config.set("a", 2);
    db.close();
    db.restore(backup.path);
    assert.equal(db.isOpen, false);
    db.open();
    assert.equal(db.config.get("a")?.value, 1);
  });

  it("handles invalid backup destinations and restore files", () => {
    const db = create();
    db.initialize();
    db.config.set("keep", "safe");
    assert.throws(() => db.backup(""), code("DB_INVALID_OPTION"));
    assert.throws(() => db.backup("bad\0path"), code("DB_INVALID_OPTION"));
    assert.throws(() => db.backup(dbPath), code("DB_INVALID_OPTION"));
    assert.throws(() => db.restore(""), code("DB_INVALID_OPTION"));
    assert.throws(() => db.restore("bad\0path"), code("DB_INVALID_OPTION"));
    assert.throws(() => db.restore(dbPath), code("DB_INVALID_OPTION"));
    assert.throws(() => db.restore(join(root, "missing-backup.db")), code("DB_RESTORE_FAILED"));
    const invalid = join(root, "not-a-db.db");
    writeFileSync(invalid, "this is not a sqlite database");
    assert.throws(() => db.restore(invalid), code("DB_RESTORE_FAILED"));
    assert.equal(db.isOpen, true);
    assert.equal(db.config.get("keep")?.value, "safe");
    assert.equal(db.checkIntegrity().ok, true);
  });
});
