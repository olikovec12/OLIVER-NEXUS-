import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  createCore,
  createMemorySink,
  isNexusError,
  Logger,
  type NexusErrorCode,
} from "../core/engine/index.ts";
import { createCommunicationManager } from "../core/communication/index.ts";
import { createSecurityManager, createSecurityModule, type SecurityManager } from "../core/security/index.ts";
import { createDatabase, createDatabaseModule, SqliteProjectStore, type NexusDatabase } from "../modules/storage/database/index.ts";
import { createFileManager, createFileModule, type FileManager } from "../modules/storage/files/index.ts";
import { createProjectManager, createProjectModule, type ProjectManager } from "../modules/storage/projects/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

describe("integration: full core stack", () => {
  let root: string;
  let projectsRoot: string;
  let now: Date;
  const clock = () => new Date(now);
  const tick = () => {
    now = new Date(now.getTime() + 1000);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-integration-"));
    projectsRoot = join(root, "projects");
    mkdirSync(projectsRoot, { recursive: true });
    now = new Date("2026-01-01T00:00:00.000Z");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("boots security, database, files and projects as one core and stops in reverse order", async () => {
    const memory = createMemorySink();
    const logger = new Logger({ level: "debug", sinks: [memory.sink] });
    const core = createCore({ name: "integration", logger });
    let security: SecurityManager | undefined;
    let db: NexusDatabase | undefined;
    let files: FileManager | undefined;
    let projects: ProjectManager | undefined;

    core.register(
      createSecurityModule({ clock, allowedRoots: [root], onReady: (ready) => { security = ready; } }),
    );
    core.register(
      createDatabaseModule({
        id: "storage.database",
        path: join(root, "app.db"),
        clock,
        onReady: (ready) => { db = ready; },
      }),
    );
    core.register(
      createFileModule({
        id: "storage.files",
        rootDirectory: projectsRoot,
        clock,
        onReady: (ready) => { files = ready; },
      }),
    );
    core.register(
      createProjectModule({
        id: "storage.projects",
        projectsRoot,
        clock,
        onReady: (ready) => { projects = ready; },
      }),
    );

    const states: string[] = [];
    core.events.on("module:ready", ({ id }) => { states.push(`ready:${id}`); });
    core.events.on("module:stopped", ({ id }) => { states.push(`stopped:${id}`); });

    await core.start();
    assert.equal(core.status().state, "running");
    assert.deepEqual(states, [
      "ready:security",
      "ready:storage.database",
      "ready:storage.files",
      "ready:storage.projects",
    ]);
    assert.ok(security && db && files && projects);
    assert.equal(db.isOpen, true);
    assert.equal(existsSync(join(root, "app.db")), true);

    states.length = 0;
    await core.stop();
    assert.deepEqual(states, [
      "stopped:storage.projects",
      "stopped:storage.files",
      "stopped:storage.database",
      "stopped:security",
    ]);
    assert.equal(db.isOpen, false);
    assert.equal(security.listSessions().length, 0);
    assert.ok(memory.entries.length > 0);
  });

  it("runs a complete project workflow through security, files, projects and SQLite", async () => {
    const db = createDatabase({ path: join(root, "app.db"), clock });
    db.initialize();
    const store = new SqliteProjectStore(db);
    const projects = createProjectManager({ projectsRoot, store, clock });
    const files = createFileManager({ rootDirectory: projectsRoot, clock });
    const security = createSecurityManager({ clock, allowedRoots: [projectsRoot] });

    security.users.createUser({ id: "alice", name: "Alice", roles: ["admin"] });
    security.users.createUser({ id: "bob", name: "Bob", roles: ["viewer"] });
    const aliceToken = security.createSession("alice").token;
    const bobToken = security.createSession("bob").token;

    const project = projects.createProject({ id: "p1", name: "Scene", type: "blender", metadata: { owner: "alice" } });
    projects.openProject(project.id);
    const relative = `${project.id}/scene.txt`;
    files.createFile(relative, "frame 1");
    projects.trackProjectFile(project.id, "scene.txt");
    assert.equal(files.readFile(relative), "frame 1");

    const absolute = join(projectsRoot, relative);
    const pending = security.requestConfirmation({
      operation: "files.delete",
      resource: absolute,
      requestedBy: "alice",
      reason: "Remove draft file",
    });
    security.approveConfirmation(pending.id, "alice");

    await assert.rejects(
      security.execute({
        sessionToken: bobToken,
        permission: "files.delete",
        operation: "files.delete",
        resource: absolute,
        destructive: true,
        confirmationId: pending.id,
        action: async () => {
          files.deleteFile(relative, { confirm: true } as never);
        },
      }),
      code("SEC_PERMISSION_DENIED"),
    );
    assert.equal(existsSync(absolute), true);

    const result = await security.execute({
      sessionToken: aliceToken,
      permission: "files.delete",
      operation: "files.delete",
      resource: absolute,
      destructive: true,
      confirmationId: pending.id,
      action: async () => {
        files.deleteFile(relative, { confirm: true } as never);
        return "deleted";
      },
    });
    assert.equal(result, "deleted");
    assert.equal(existsSync(absolute), false);
    assert.equal(security.getConfirmation(pending.id), undefined);

    tick();
    projects.closeProject(project.id);
    projects.renameProject(project.id, "Scene Final");
    db.history.record("security.operation", "file", relative, { by: "alice" });

    const reloadedDb = createDatabase({ path: join(root, "app.db"), clock });
    reloadedDb.initialize();
    const reloaded = createProjectManager({ projectsRoot, store: new SqliteProjectStore(reloadedDb), clock });
    const saved = reloaded.getProject("p1");
    assert.equal(saved.name, "Scene Final");
    assert.equal(saved.status, "closed");
    assert.deepEqual(saved.metadata, { owner: "alice" });
    assert.equal(saved.files[0]?.path, "scene.txt");
    assert.deepEqual(
      reloadedDb.history.list({ entityType: "project" }).map((entry) => entry.operation),
      ["project.save", "project.save", "project.save", "project.save", "project.save"],
    );
    assert.equal(reloadedDb.history.search("security.operation").length, 1);

    const audit = security.audit.list({ type: "authorization" });
    assert.ok(audit.some((event) => event.success === false && event.actor === "bob"));
    assert.ok(audit.some((event) => event.success === true && event.actor === "alice"));

    reloadedDb.close();
    db.close();
    security.dispose();
  });

  it("keeps database, projects and operation history consistent across module restarts", async () => {
    const dbPath = join(root, "app.db");
    const core = createCore({ name: "restart-test" });
    let db: NexusDatabase | undefined;
    let projects: ProjectManager | undefined;
    let files: FileManager | undefined;

    core.register(createDatabaseModule({ path: dbPath, clock, onReady: (ready) => { db = ready; } }));
    core.register(createFileModule({ rootDirectory: projectsRoot, clock, onReady: (ready) => { files = ready; } }));
    core.register(
      createProjectModule({
        projectsRoot,
        store: undefined,
        clock,
        onReady: (ready) => { projects = ready; },
      }),
    );

    await core.start();
    assert.ok(db && projects && files);
    projects.createProject({ id: "p1", name: "First", type: "workflow" });
    db.config.set("app.theme", "dark");
    files.createFile("p1/a.txt", "data");
    await core.stop();

    let db2: NexusDatabase | undefined;
    const core2 = createCore({ name: "restart-test-2" });
    core2.register(createDatabaseModule({ path: dbPath, clock, onReady: (ready) => { db2 = ready; } }));
    await core2.start();
    assert.ok(db2);
    assert.equal(db2.config.get("app.theme")?.value, "dark");
    const repo = new SqliteProjectStore(db2);
    assert.equal(repo.repository.findById("p1"), undefined);
    repo.save(projects.getProject("p1"));
    assert.equal(new SqliteProjectStore(db2).repository.findById("p1")?.name, "First");

    const backupPath = join(root, "backup.db");
    db2.backup(backupPath);
    db2.config.set("app.theme", "light");
    db2.restore(backupPath);
    assert.equal(db2.config.get("app.theme")?.value, "dark");
    assert.equal(new SqliteProjectStore(db2).repository.findById("p1")?.name, "First");
    await core2.stop();
  });
});

describe("integration: communication with security and storage", () => {
  let root: string;
  let now: Date;
  const clock = () => new Date(now);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-integration-comm-"));
    now = new Date("2026-01-01T00:00:00.000Z");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("routes a redacted request between modules and maps security errors back to the caller", async () => {
    const memory = createMemorySink();
    const logger = new Logger({ level: "debug", sinks: [memory.sink] });
    const security = createSecurityManager({ logger, clock, allowedRoots: [root] });
    security.registerModule("connectors.blender", ["files.read", "files.write"]);
    const comm = createCommunicationManager({ logger, clock });

    const files = createFileManager({ rootDirectory: root, clock });
    files.createFile("scene.txt", "frame 1");
    const received: unknown[] = [];

    comm.registerParticipant({
      id: "storage",
      handler: async (message) => {
        received.push(message.payload);
        const payload = message.payload as { action: string; path: string };
        if (payload.action === "read") {
          security.authorizeModule("connectors.blender", "files.read");
          return { content: files.readFile(payload.path) };
        }
        if (payload.action === "delete") {
          security.authorizeModule("connectors.blender", "files.delete");
          return { deleted: true };
        }
        return { action: payload.action };
      },
    });
    comm.registerParticipant("connectors.blender");

    const response = await comm.request("connectors.blender", {
      recipientId: "storage",
      payload: { action: "read", path: "scene.txt", apiKey: "sk-live-secret" },
    });
    assert.deepEqual(response.payload, { content: "frame 1" });
    assert.equal((received[0] as { apiKey: string }).apiKey, "[REDACTED]");
    assert.equal(memory.entries.some((entry) => JSON.stringify(entry).includes("sk-live-secret")), false);

    await assert.rejects(
      comm.request("connectors.blender", {
        recipientId: "storage",
        payload: { action: "delete", path: "scene.txt" },
      }),
      (error: unknown) => {
        if (!isNexusError(error, "COMM_REQUEST_REJECTED")) return false;
        return isNexusError(error.cause, "SEC_MODULE_DENIED");
      },
    );
    assert.equal(existsSync(join(root, "scene.txt")), true);
    assert.equal(security.audit.list({ type: "module", success: false }).length, 1);

    await assert.rejects(
      comm.send("storage", {
        recipientId: "connectors.blender",
        senderId: "forged",
        payload: {},
      } as never),
      code("COMM_SPOOFING"),
    );

    const channelReceived: unknown[] = [];
    comm.createChannel("workflow-status", "connectors.blender");
    comm.subscribe("storage", "workflow-status", (message) => {
      channelReceived.push(message.payload);
    });
    await comm.broadcast("connectors.blender", "workflow-status", { payload: { status: "complete", token: "abc123" } });
    assert.deepEqual(channelReceived, [{ status: "complete", token: "[REDACTED]" }]);
    security.dispose();
  });

  it("handles concurrent requests and keeps history and projects separated", async () => {
    const db = createDatabase({ path: join(root, "app.db"), clock });
    db.initialize();
    const store = new SqliteProjectStore(db);
    const projects = createProjectManager({ projectsRoot: root, store, clock });
    const files = createFileManager({ rootDirectory: root, clock });
    const comm = createCommunicationManager({ clock });

    comm.registerParticipant({
      id: "projects",
      handler: (message) => {
        const payload = message.payload as { name: string };
        const project = projects.createProject({ name: payload.name, type: "workflow" });
        files.createFile(`${project.id}/notes.txt`, payload.name);
        return { id: project.id, name: project.name };
      },
    });
    comm.registerParticipant("workflow");

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        comm.request<{ id: string; name: string }>("workflow", {
          recipientId: "projects",
          payload: { name: `Project ${index}` },
        }),
      ),
    );
    const ids = responses.map((response) => response.payload.id);
    assert.equal(new Set(ids).size, 10);
    assert.equal(projects.listProjects().length, 10);
    assert.equal(new SqliteProjectStore(db).repository.count(), 10);
    for (const [index, id] of ids.entries()) {
      assert.equal(files.readFile(`${id}/notes.txt`), `Project ${index}`);
    }
    db.close();
  });
});

describe("integration: regression checks", () => {
  it("keeps stable error codes and consistent option validation across systems", () => {
    assert.throws(() => createCore({ hookTimeoutMs: 0 }), code("CONFIG_INVALID"));
    assert.throws(() => createSecurityManager(null as never), code("SEC_INVALID_OPTION"));
    assert.throws(() => createFileManager({ rootDirectory: "" }), code("FILE_INVALID_OPTION"));
    assert.throws(() => createProjectManager({ projectsRoot: "" }), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => createDatabase({ path: "" }), code("DB_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ requestTimeoutMs: 0 }), code("COMM_INVALID_OPTION"));
    const error = new TypeError("boom");
    assert.equal(isNexusError(error, "CORE_INVALID_STATE"), false);
  });

  it("redacts secrets across security, communication and logging boundaries", async () => {
    const memory = createMemorySink();
    const logger = new Logger({ level: "debug", sinks: [memory.sink] });
    const security = createSecurityManager({ logger });
    const comm = createCommunicationManager({ logger });
    comm.registerParticipant({ id: "echo", handler: (message) => message.payload });
    comm.registerParticipant("caller");
    const payload = await comm.request("caller", {
      recipientId: "echo",
      payload: { password: "hunter2", nested: { apiKey: "sk-123456" }, url: "https://user:pass@example.com" },
    });
    assert.deepEqual(payload.payload, {
      password: "[REDACTED]",
      nested: { apiKey: "[REDACTED]" },
      url: "https://user:[REDACTED]@example.com",
    });
    security.audit.record({
      type: "system",
      severity: "info",
      actor: "tester",
      action: "test.redaction",
      success: true,
      message: "login with Bearer abc.def.ghi",
    });
    const serialized = JSON.stringify(memory.entries);
    for (const secret of ["hunter2", "sk-123456", "abc.def.ghi", "user:pass"]) {
      assert.equal(serialized.includes(secret), false, `log leaked ${secret}`);
    }
    security.dispose();
  });
});
