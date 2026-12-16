import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createCore, createMemorySink, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createFileManager } from "../modules/storage/files/index.ts";
import {
  createProjectManager,
  createProjectModule,
  InMemoryProjectStore,
  ProjectManager,
} from "../modules/storage/projects/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

describe("projects: manager", () => {
  let root: string;
  let memory: ReturnType<typeof createMemorySink>;
  let manager: ProjectManager;
  let now: Date;
  const clock = () => new Date(now);
  const tick = () => {
    now = new Date(now.getTime() + 1000);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-projects-"));
    now = new Date("2026-01-01T00:00:00.000Z");
    memory = createMemorySink();
    manager = createProjectManager({
      projectsRoot: root,
      clock,
      logger: new Logger({ level: "debug", sinks: [memory.sink] }),
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("creates projects with a unique id, directory, dates and metadata", () => {
    const a = manager.createProject({ name: "Demo", type: "workflow", metadata: { author: "Ada", tags: ["a"], nested: { ok: true } } });
    const b = manager.createProject({ name: "Second", type: "script" });
    assert.match(a.id, /^prj_[0-9a-f-]+$/);
    assert.notEqual(a.id, b.id);
    assert.equal(a.name, "Demo");
    assert.equal(a.type, "workflow");
    assert.equal(a.directory, a.id);
    assert.equal(a.status, "closed");
    assert.equal(a.createdAt, "2026-01-01T00:00:00.000Z");
    assert.equal(a.updatedAt, a.createdAt);
    assert.equal(a.lastModifiedAt, a.createdAt);
    assert.deepEqual(a.metadata, { author: "Ada", tags: ["a"], nested: { ok: true } });
    assert.deepEqual(a.files, []);
    assert.equal(existsSync(join(root, a.id)), true);
    assert.equal(manager.getProject(a.id).id, a.id);
    assert.equal(manager.findProject(a.id)?.name, "Demo");
    assert.equal(manager.findProject("missing"), undefined);
    assert.ok(memory.entries.some((entry) => entry.scope === "projects" && entry.message.includes(a.id)));
    assert.equal(manager.getProjectDirectoryPath(a.id), join(root, a.id));
  });

  it("supports custom ids, directories and id generators", () => {
    const project = manager.createProject({ id: "custom-1", name: "Custom", type: "doc", directory: "nested/dir" });
    assert.equal(project.id, "custom-1");
    assert.equal(project.directory, "nested/dir");
    assert.equal(existsSync(join(root, "nested", "dir")), true);
    assert.throws(() => manager.createProject({ id: "custom-1", name: "Dup", type: "doc" }), code("PROJECT_DUPLICATE"));
    const custom = createProjectManager({ projectsRoot: root, clock, idGenerator: () => "gen-1" });
    const generated = custom.createProject({ name: "Generated", type: "doc" });
    assert.equal(generated.id, "gen-1");
    assert.throws(
      () => manager.createProject({ name: "Existing dir", type: "doc", directory: "nested" }),
      code("PROJECT_DIRECTORY_EXISTS"),
    );
  });

  it("rejects invalid project input", () => {
    const bad: unknown[] = [
      null,
      { name: "", type: "doc" },
      { name: "x", type: "" },
      { name: "x", type: "doc", id: "../bad" },
      { name: "x", type: "doc", directory: "../escape" },
      { name: "x", type: "doc", directory: "/absolute" },
      { name: "x", type: "doc", directory: "C:/win" },
      { name: "x", type: "doc", directory: "." },
      { name: "x", type: "doc", metadata: { fn: () => 1 } },
      { name: "x", type: "doc", metadata: { num: Number.NaN } },
      { name: "x", type: "doc", metadata: [] },
    ];
    for (const input of bad) {
      assert.throws(() => manager.createProject(input as never), (error: unknown) => {
        return isNexusError(error, "PROJECT_INVALID_OPTION");
      });
    }
    assert.throws(() => manager.createProject({ name: "Missing type" } as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => createProjectManager(null as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => createProjectManager({ projectsRoot: root, logger: {} as never }), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => createProjectManager({ projectsRoot: root, clock: "x" as never }), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => createProjectManager({ projectsRoot: root, registry: {} as never }), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => createProjectManager({ projectsRoot: root, store: "x" as never }), code("PROJECT_INVALID_OPTION"));
  });

  it("opens and closes projects with state checks", () => {
    const project = manager.createProject({ id: "p1", name: "One", type: "workflow" });
    tick();
    const opened = manager.openProject(project.id);
    assert.equal(opened.status, "open");
    assert.equal(opened.updatedAt, "2026-01-01T00:00:01.000Z");
    assert.equal(opened.createdAt, project.createdAt);
    assert.throws(() => manager.openProject(project.id), code("PROJECT_INVALID_STATE"));
    tick();
    const closed = manager.closeProject(project.id);
    assert.equal(closed.status, "closed");
    assert.throws(() => manager.closeProject(project.id), code("PROJECT_INVALID_STATE"));
    assert.throws(() => manager.openProject("missing"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => manager.closeProject("missing"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => manager.openProject(""), code("PROJECT_INVALID_OPTION"));
  });

  it("renames projects and updates metadata", () => {
    const project = manager.createProject({ id: "p1", name: "Old", type: "workflow", metadata: { a: 1, keep: "yes" } });
    tick();
    const renamed = manager.renameProject(project.id, "New Name");
    assert.equal(renamed.name, "New Name");
    assert.equal(renamed.updatedAt, "2026-01-01T00:00:01.000Z");
    assert.equal(renamed.lastModifiedAt, renamed.updatedAt);
    tick();
    const updated = manager.updateProject(project.id, { type: "automation", metadata: { a: 2, b: [1, 2] } });
    assert.equal(updated.type, "automation");
    assert.deepEqual(updated.metadata, { a: 2, keep: "yes", b: [1, 2] });
    const patched = manager.updateProjectMetadata(project.id, { extra: { nested: "ok" } });
    assert.deepEqual(patched.metadata, { a: 2, keep: "yes", b: [1, 2], extra: { nested: "ok" } });
    assert.throws(() => manager.renameProject(project.id, "  "), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.updateProject(project.id, { status: "open" } as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.updateProject(project.id, null as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.updateProjectMetadata(project.id, { bad: undefined } as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.renameProject("missing", "X"), code("PROJECT_NOT_FOUND"));
  });

  it("archives and restores projects", () => {
    const project = manager.createProject({ id: "p1", name: "One", type: "workflow" });
    manager.openProject(project.id);
    tick();
    const archived = manager.archiveProject(project.id);
    assert.equal(archived.status, "archived");
    assert.equal(archived.archivedAt, "2026-01-01T00:00:01.000Z");
    assert.throws(() => manager.archiveProject(project.id), code("PROJECT_INVALID_STATE"));
    assert.throws(() => manager.openProject(project.id), code("PROJECT_INVALID_STATE"));
    tick();
    const restored = manager.restoreProject(project.id);
    assert.equal(restored.status, "closed");
    assert.equal(restored.archivedAt, undefined);
    assert.equal(restored.updatedAt, "2026-01-01T00:00:02.000Z");
    assert.equal(manager.openProject(project.id).status, "open");
    assert.throws(() => manager.restoreProject(project.id), code("PROJECT_INVALID_STATE"));
    assert.throws(() => manager.archiveProject("missing"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => manager.restoreProject("missing"), code("PROJECT_NOT_FOUND"));
  });

  it("detects missing project directories", () => {
    manager.createProject({ id: "ok", name: "Ok", type: "workflow" });
    manager.createProject({ id: "gone", name: "Gone", type: "workflow" });
    assert.deepEqual(manager.detectMissingDirectories(), []);
    rmSync(join(root, "gone"), { recursive: true, force: true });
    assert.deepEqual(manager.detectMissingDirectories().map((project) => project.id), ["gone"]);
    assert.throws(() => manager.openProject("gone"), code("PROJECT_DIRECTORY_MISSING"));
    writeFileSync(join(root, "gone"), "not a directory");
    assert.deepEqual(manager.detectMissingDirectories().map((project) => project.id), ["gone"]);
    assert.throws(() => manager.openProject("gone"), code("PROJECT_DIRECTORY_MISSING"));
    assert.throws(() => manager.syncProjectFiles("gone"), code("PROJECT_DIRECTORY_MISSING"));
  });

  it("tracks, syncs and untracks project files", () => {
    const project = manager.createProject({ id: "p1", name: "One", type: "workflow" });
    const files = createFileManager({ rootDirectory: root });
    files.createFile(`${project.directory}/notes.txt`, "hello");
    tick();
    const tracked = manager.trackProjectFile(project.id, "notes.txt");
    assert.equal(tracked.path, "notes.txt");
    assert.equal(tracked.name, "notes.txt");
    assert.equal(tracked.extension, "txt");
    assert.equal(tracked.size, 5);
    assert.equal(tracked.trackedAt, "2026-01-01T00:00:01.000Z");
    assert.equal(manager.getProject(project.id).files.length, 1);
    files.createFile(`${project.directory}/docs/readme.md`, "# Hi", { createParents: true });
    files.createFile(`${project.directory}/a.txt`, "a");
    tick();
    const synced = manager.syncProjectFiles(project.id);
    assert.deepEqual(synced.files.map((file) => file.path), ["a.txt", "docs/readme.md", "notes.txt"]);
    assert.equal(synced.files.find((file) => file.path === "notes.txt")?.trackedAt, "2026-01-01T00:00:01.000Z");
    assert.equal(synced.files.find((file) => file.path === "a.txt")?.trackedAt, "2026-01-01T00:00:02.000Z");
    assert.equal(synced.lastModifiedAt, "2026-01-01T00:00:02.000Z");
    const again = manager.trackProjectFile(project.id, "notes.txt");
    assert.equal(again.trackedAt, "2026-01-01T00:00:01.000Z");
    assert.equal(manager.getProject(project.id).files.length, 3);
    const untracked = manager.untrackProjectFile(project.id, "a.txt");
    assert.deepEqual(untracked.files.map((file) => file.path), ["docs/readme.md", "notes.txt"]);
    assert.throws(() => manager.untrackProjectFile(project.id, "a.txt"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => manager.trackProjectFile(project.id, "docs"), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.trackProjectFile(project.id, "../outside.txt"), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.trackProjectFile(project.id, "/etc/passwd"), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.trackProjectFile(project.id, "missing.txt"), code("FILE_NOT_FOUND"));
    assert.throws(() => manager.untrackProjectFile(project.id, "../x"), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.syncProjectFiles("missing"), code("PROJECT_NOT_FOUND"));
  });

  it("lists, searches, registers and unregisters projects", () => {
    now = new Date("2026-01-01T00:00:00.000Z");
    manager.createProject({ id: "p1", name: "Website Redesign", type: "web" });
    tick();
    manager.createProject({ id: "p2", name: "website backend", type: "web" });
    tick();
    manager.createProject({ id: "p3", name: "Mobile App", type: "mobile" });
    manager.openProject("p1");
    assert.deepEqual(manager.listProjects().map((project) => project.id), ["p1", "p2", "p3"]);
    assert.deepEqual(manager.listProjects({ status: "open" }).map((project) => project.id), ["p1"]);
    assert.deepEqual(manager.listProjects({ type: "web" }).map((project) => project.id), ["p1", "p2"]);
    assert.deepEqual(manager.searchProjectsByName("WEB").map((project) => project.id), ["p1", "p2"]);
    assert.deepEqual(manager.searchProjectsByName("website", { type: "web", status: "closed" }).map((project) => project.id), ["p2"]);
    assert.equal(manager.searchProjectsByName("nothing").length, 0);
    assert.throws(() => manager.listProjects({ status: "bad" as never }), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => manager.findProject(""), code("PROJECT_INVALID_OPTION"));
    const removed = manager.unregisterProject("p3");
    assert.equal(removed.id, "p3");
    assert.equal(manager.findProject("p3"), undefined);
    assert.equal(existsSync(join(root, "p3")), true);
    assert.throws(() => manager.unregisterProject("p3"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => manager.getProject("p3"), code("PROJECT_NOT_FOUND"));
  });

  it("registers existing project records and persists through a store", () => {
    const store = new InMemoryProjectStore();
    const first = createProjectManager({ projectsRoot: root, clock, store });
    const project = first.createProject({ id: "p1", name: "Stored", type: "workflow", metadata: { x: 1 } });
    const second = createProjectManager({ projectsRoot: root, clock, store });
    assert.deepEqual(second.getProject("p1"), project);
    const manual = {
      id: "manual",
      name: "Manual",
      type: "custom",
      directory: "manual-dir",
      status: "closed" as const,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastModifiedAt: "2026-01-01T00:00:00.000Z",
      metadata: { imported: true },
      files: [],
    };
    const registered = second.registerProject(manual);
    assert.equal(registered.id, "manual");
    assert.deepEqual(second.detectMissingDirectories().map((entry) => entry.id), ["manual"]);
    assert.throws(() => second.registerProject(manual), code("PROJECT_DUPLICATE"));
    assert.throws(() => second.registerProject({ ...manual, id: "bad id" } as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => second.registerProject({ ...manual, id: "x", status: "weird" } as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => second.registerProject({ ...manual, id: "y", createdAt: "not-date" } as never), code("PROJECT_INVALID"));
    assert.throws(() => second.registerProject(null as never), code("PROJECT_INVALID"));
    assert.equal(second.unregisterProject("manual").id, "manual");
    assert.equal(second.findProject("manual"), undefined);
  });

  it("registers with NEXUS CORE as a module", async () => {
    const core = createCore({ name: "project-test" });
    let ready: ProjectManager | undefined;
    core.register(createProjectModule({
      projectsRoot: root,
      onReady: (projectManager) => {
        ready = projectManager;
      },
    }));
    await core.start();
    assert.ok(ready instanceof ProjectManager);
    const project = ready.createProject({ id: "core-project", name: "Core", type: "workflow" });
    assert.equal(project.id, "core-project");
    await core.stop();
  });
});
