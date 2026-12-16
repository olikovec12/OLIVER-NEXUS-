import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createCore, createMemorySink, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import {
  createDatabase,
  createDatabaseModule,
  NexusDatabase,
  ProjectRepository,
  SqliteProjectStore,
} from "../modules/storage/database/index.ts";
import { createFileManager } from "../modules/storage/files/index.ts";
import { createProjectManager } from "../modules/storage/projects/index.ts";
import type { Project } from "../modules/storage/projects/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function makeProject(id: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    name: overrides.name ?? "Demo Project",
    type: overrides.type ?? "workflow",
    directory: overrides.directory ?? id,
    status: overrides.status ?? "closed",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-01-01T00:00:00.000Z",
    lastModifiedAt: overrides.lastModifiedAt ?? "2026-01-01T00:00:00.000Z",
    ...(overrides.archivedAt === undefined ? {} : { archivedAt: overrides.archivedAt }),
    metadata: overrides.metadata ?? { author: "Ada", tags: ["a", "b"], nested: { ok: true, count: 2 } },
    files: overrides.files ?? [
      { path: "docs/readme.md", name: "readme.md", extension: "md", size: 10, modifiedAt: "2026-01-01T00:00:00.000Z", trackedAt: "2026-01-02T00:00:00.000Z" },
      { path: "notes.txt", name: "notes.txt", extension: "txt", size: 5, modifiedAt: "2026-01-01T00:00:00.000Z", trackedAt: "2026-01-01T00:00:00.000Z" },
    ],
  };
}

describe("database: project repository", () => {
  let root: string;
  let db: NexusDatabase;
  let repository: ProjectRepository;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-dbproj-"));
    db = createDatabase({ path: join(root, "app.db") });
    db.initialize();
    repository = new ProjectRepository(db);
  });

  afterEach(() => {
    if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("saves, reads, updates and deletes projects with metadata and files", () => {
    const project = makeProject("p1");
    repository.save(project);
    assert.deepEqual(repository.findById("p1"), project);
    assert.equal(repository.count(), 1);
    assert.deepEqual(repository.loadAll(), [project]);
    assert.equal(repository.findById("missing"), undefined);
    assert.deepEqual(
      db.all<{ path: string }>("SELECT path FROM file_metadata WHERE project_id = ? ORDER BY path", ["p1"]).map((row) => row.path),
      ["docs/readme.md", "notes.txt"],
    );
    assert.equal(db.all("SELECT key FROM project_metadata WHERE project_id = ?", ["p1"]).length, 3);

    const updated = makeProject("p1", {
      name: "Updated",
      status: "open",
      metadata: { only: "one" },
      files: [
        { path: "new.md", name: "new.md", extension: "md", size: 3, modifiedAt: "2026-01-03T00:00:00.000Z", trackedAt: "2026-01-03T00:00:00.000Z" },
      ],
      updatedAt: "2026-01-03T00:00:00.000Z",
      lastModifiedAt: "2026-01-03T00:00:00.000Z",
    });
    repository.save(updated);
    assert.deepEqual(repository.findById("p1"), updated);
    assert.equal(repository.count(), 1);
    assert.deepEqual(db.all<{ key: string }>("SELECT key FROM project_metadata WHERE project_id = ?", ["p1"]).map((row) => row.key), ["only"]);
    assert.deepEqual(db.all<{ path: string }>("SELECT path FROM file_metadata WHERE project_id = ?", ["p1"]).map((row) => row.path), ["new.md"]);

    repository.save(makeProject("p2", { name: "Second", createdAt: "2026-01-02T00:00:00.000Z", files: [] }));
    assert.deepEqual(repository.loadAll().map((entry) => entry.id), ["p1", "p2"]);
    assert.equal(repository.delete("p1"), true);
    assert.equal(repository.delete("p1"), false);
    assert.equal(repository.count(), 1);
    assert.equal(db.all("SELECT key FROM project_metadata WHERE project_id = ?", ["p1"]).length, 0);
    assert.equal(db.all("SELECT path FROM file_metadata WHERE project_id = ?", ["p1"]).length, 0);
  });

  it("stores archived projects and searches by name, status and type", () => {
    repository.save(makeProject("p1", { name: "Website Redesign", type: "web", status: "open", createdAt: "2026-01-01T00:00:00.000Z", files: [] }));
    repository.save(makeProject("p2", { name: "Website Backend", type: "web", status: "closed", createdAt: "2026-01-02T00:00:00.000Z", files: [] }));
    repository.save(
      makeProject("p3", {
        name: "Mobile App",
        type: "mobile",
        status: "archived",
        archivedAt: "2026-01-04T00:00:00.000Z",
        createdAt: "2026-01-03T00:00:00.000Z",
        files: [],
      }),
    );
    assert.equal(repository.findById("p3")?.archivedAt, "2026-01-04T00:00:00.000Z");
    assert.deepEqual(repository.searchByName("website").map((entry) => entry.id), ["p1", "p2"]);
    assert.deepEqual(repository.searchByName("WEB", { status: "open" }).map((entry) => entry.id), ["p1"]);
    assert.deepEqual(repository.searchByName("", { type: "mobile" }).map((entry) => entry.id), ["p3"]);
    assert.deepEqual(repository.searchByName("website", { type: "web", status: "closed" }).map((entry) => entry.id), ["p2"]);
    assert.deepEqual(repository.searchByName("100%").length, 0);
    assert.deepEqual(repository.searchByName("app").map((entry) => entry.id), ["p3"]);
    assert.throws(() => repository.searchByName(5 as never), code("DB_INVALID_OPTION"));
    assert.throws(() => repository.searchByName("x", { status: "bad" as never }), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.searchByName("x", { type: "" }), code("DB_INVALID_OPTION"));
    assert.throws(() => repository.searchByName("x", null as never), code("DB_INVALID_OPTION"));
  });

  it("rejects invalid project records", () => {
    assert.throws(() => repository.save(null as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.save({ ...makeProject("p1"), id: "bad id" } as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.save({ ...makeProject("p1"), status: "weird" } as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.save({ ...makeProject("p1"), createdAt: "not-a-date" } as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.save({ ...makeProject("p1"), metadata: { fn: () => 1 } } as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.save({ ...makeProject("p1"), files: "x" } as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.save({ ...makeProject("p1"), files: [{ path: "a" }] } as never), code("DB_INVALID_RECORD"));
    assert.throws(() => repository.findById(""), code("DB_INVALID_OPTION"));
    assert.throws(() => repository.delete(""), code("DB_INVALID_OPTION"));
  });
});

describe("database: project persistence integration", () => {
  let root: string;
  let projectsRoot: string;
  let dbPath: string;
  let db: NexusDatabase;
  let now: Date;
  const clock = () => new Date(now);
  const tick = () => {
    now = new Date(now.getTime() + 1000);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-dbint-"));
    projectsRoot = join(root, "projects");
    mkdirSync(projectsRoot, { recursive: true });
    dbPath = join(root, "app.db");
    now = new Date("2026-01-01T00:00:00.000Z");
    db = createDatabase({ path: dbPath, clock });
    db.initialize();
  });

  afterEach(() => {
    if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("persists projects through the Project Manager and SQLite store", () => {
    const store = new SqliteProjectStore(db);
    const manager = createProjectManager({ projectsRoot, store, clock });
    const created = manager.createProject({ id: "p1", name: "Persisted", type: "workflow", metadata: { owner: "Ada", count: 2 } });
    manager.openProject("p1");
    tick();
    manager.updateProjectMetadata("p1", { stage: "draft" });
    const files = createFileManager({ rootDirectory: projectsRoot });
    files.createFile("p1/notes.txt", "hello");
    manager.trackProjectFile("p1", "notes.txt");
    const expected = manager.getProject("p1");
    assert.equal(expected.name, "Persisted");
    assert.equal(expected.status, "open");
    assert.deepEqual(expected.metadata, { owner: "Ada", count: 2, stage: "draft" });
    assert.equal(expected.files[0]?.path, "notes.txt");

    const secondDb = createDatabase({ path: dbPath, clock });
    secondDb.initialize();
    const secondManager = createProjectManager({ projectsRoot, store: new SqliteProjectStore(secondDb), clock });
    assert.deepEqual(secondManager.getProject("p1"), expected);
    tick();
    secondManager.renameProject("p1", "Renamed");
    secondManager.closeProject("p1");
    secondManager.archiveProject("p1");
    tick();
    secondManager.restoreProject("p1");
    secondDb.close();

    const thirdManager = createProjectManager({ projectsRoot, store: new SqliteProjectStore(db), clock });
    const restored = thirdManager.getProject("p1");
    assert.equal(restored.name, "Renamed");
    assert.equal(restored.status, "closed");
    assert.equal(restored.archivedAt, undefined);
    assert.deepEqual(restored.metadata, expected.metadata);
    assert.deepEqual(restored.files, expected.files);

    thirdManager.unregisterProject("p1");
    assert.equal(thirdManager.findProject("p1"), undefined);
    const fourthManager = createProjectManager({ projectsRoot, store: new SqliteProjectStore(db), clock });
    assert.equal(fourthManager.findProject("p1"), undefined);
    assert.equal(created.id, "p1");
  });

  it("detects missing directories for projects loaded from SQLite", () => {
    const store = new SqliteProjectStore(db);
    const manager = createProjectManager({ projectsRoot, store, clock });
    manager.createProject({ id: "p1", name: "Gone", type: "workflow" });
    rmSync(join(projectsRoot, "p1"), { recursive: true, force: true });
    const reloaded = createProjectManager({ projectsRoot, store: new SqliteProjectStore(db), clock });
    assert.deepEqual(reloaded.detectMissingDirectories().map((project) => project.id), ["p1"]);
    assert.throws(() => reloaded.openProject("p1"), code("PROJECT_DIRECTORY_MISSING"));
  });

  it("persists configuration across shutdown and reopens", () => {
    db.config.set("app.theme", "dark");
    db.config.set("app.limits", { max: 10, items: [1, 2] });
    const backup = db.backup(join(root, "backup.db"));
    db.config.set("app.theme", "light");
    db.restore(backup.path);
    assert.equal(db.config.get("app.theme")?.value, "dark");
    db.close();
    const reopened = createDatabase({ path: dbPath });
    reopened.initialize();
    assert.deepEqual(reopened.config.get("app.limits")?.value, { max: 10, items: [1, 2] });
    reopened.close();
  });

  it("logs project store operations in the operation history", () => {
    const logger = new Logger({ level: "debug", sinks: [createMemorySink().sink] });
    const store = new SqliteProjectStore(db, { logger });
    store.save(makeProject("p1"));
    store.save(makeProject("p1", { name: "Renamed", files: [] }));
    store.remove("p1");
    store.remove("p1");
    const entries = db.history.list({ entityType: "project" });
    assert.deepEqual(entries.map((entry) => entry.operation), ["project.remove", "project.save", "project.save"]);
    assert.equal(entries[2]?.entityId, "p1");
    assert.deepEqual(entries[0]?.details, null);
    assert.equal(new SqliteProjectStore(db, { recordHistory: false }).repository.count(), 0);
    const quietStore = new SqliteProjectStore(db, { recordHistory: false });
    quietStore.save(makeProject("p2", { files: [] }));
    assert.equal(db.history.count(), 3);
    assert.throws(() => new SqliteProjectStore(db, null as never), code("DB_INVALID_OPTION"));
    assert.throws(() => new SqliteProjectStore(db, { logger: {} as never }), code("DB_INVALID_OPTION"));
    assert.throws(() => new SqliteProjectStore(db, { recordHistory: "yes" as never }), code("DB_INVALID_OPTION"));
  });

  it("registers with NEXUS CORE as a database module", async () => {
    const core = createCore({ name: "database-test" });
    let ready: NexusDatabase | undefined;
    core.register(
      createDatabaseModule({
        path: join(root, "module.db"),
        clock,
        onReady: (database) => {
          ready = database;
        },
      }),
    );
    await core.start();
    assert.ok(ready instanceof NexusDatabase);
    assert.equal(ready.isOpen, true);
    ready.config.set("fromModule", true);
    assert.equal(ready.config.get("fromModule")?.value, true);
    await core.stop();
    assert.equal(ready.isOpen, false);
  });
});
