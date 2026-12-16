import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  createCore,
  createMemorySink,
  EventBus,
  isNexusError,
  Logger,
  NexusError,
  type NexusErrorCode,
} from "../core/engine/index.ts";
import {
  BUILT_IN_ROLES,
  createRoleRegistry,
  createSecurityManager,
  createSecurityModule,
  permissionMatches,
  type SecurityManager,
} from "../core/security/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function setup() {
  let now = new Date("2026-03-01T08:00:00.000Z").getTime();
  const clock = () => new Date(now);
  const memory = createMemorySink();
  const logger = new Logger({ level: "debug", scope: "test", sinks: [memory.sink] });
  const bus = new EventBus();
  const events: unknown[] = [];
  bus.on("security:event", (event) => {
    events.push(event);
  });
  const security = createSecurityManager({ logger, events: bus, clock, sessionTtlMs: 10_000, confirmationTtlMs: 10_000 });
  const tick = (ms = 1000) => {
    now += ms;
  };
  return { security, memory, logger, events, tick, clock };
}

function actor(security: SecurityManager, id: string, roles: readonly string[] = ["user"]) {
  security.users.createUser({ id, name: id, roles });
  const created = security.createSession(id);
  return { token: created.token, session: created.session };
}

describe("security: roles and users", () => {
  it("provides built-in roles and supports custom roles", () => {
    const { security } = setup();
    assert.deepEqual(security.roles.listRoles().map((role) => role.id), ["admin", "operator", "user", "viewer"]);
    assert.equal(security.roles.requireRole("admin").builtIn, true);
    assert.deepEqual(security.roles.requireRole("viewer").permissions, ["files.read"]);
    assert.equal(BUILT_IN_ROLES.length, 4);

    const custom = security.roles.createRole({
      id: "designer",
      name: "Designer",
      description: "Works with Blender files",
      permissions: ["files.read", "files.write", "connectors.execute"],
    });
    assert.equal(custom.builtIn, false);
    assert.deepEqual(custom.permissions, ["files.read", "files.write", "connectors.execute"]);
    assert.throws(() => security.roles.createRole({ id: "designer", name: "Again", permissions: [] }), code("SEC_ROLE_EXISTS"));
    assert.throws(() => security.roles.createRole({ id: "admin", name: "Again", permissions: ["*"] }), code("SEC_ROLE_EXISTS"));
    assert.throws(() => security.roles.createRole({ id: "Bad Id", name: "Bad", permissions: [] }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.roles.createRole({ id: "x", name: "X", permissions: ["Files"] }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.roles.createRole({ id: "x", name: "X", permissions: "files.read" as never }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.roles.createRole({ id: "x", name: "  ", permissions: [] }), code("SEC_INVALID_OPTION"));

    const updated = security.roles.updateRole("designer", { name: "Senior Designer", permissions: ["files.*"] });
    assert.equal(updated.name, "Senior Designer");
    assert.deepEqual(updated.permissions, ["files.*"]);
    assert.throws(() => security.roles.updateRole("admin", { name: "Hacked" }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.roles.updateRole("missing", { name: "X" }), code("SEC_ROLE_NOT_FOUND"));
    assert.equal(security.roles.deleteRole("designer"), true);
    assert.equal(security.roles.deleteRole("designer"), false);
    assert.throws(() => security.roles.deleteRole("viewer"), code("SEC_INVALID_OPTION"));
    assert.ok(security.audit.list({ type: "role" }).length >= 3);

    const standalone = createRoleRegistry({
      roles: [{ id: "auditor", name: "Auditor", permissions: ["audit.read"] }],
    });
    assert.ok(standalone.hasRole("auditor"));
    assert.throws(() => createRoleRegistry({ roles: [{ id: "admin", name: "Dup", permissions: [] }] }), code("SEC_ROLE_EXISTS"));
  });

  it("matches exact permissions, namespace wildcards and the global wildcard", () => {
    assert.equal(permissionMatches("files.read", "files.read"), true);
    assert.equal(permissionMatches("files.*", "files.read"), true);
    assert.equal(permissionMatches("files.*", "files.delete"), true);
    assert.equal(permissionMatches("files.*", "files"), false);
    assert.equal(permissionMatches("files.*", "files2.read"), false);
    assert.equal(permissionMatches("*", "anything.at-all"), true);
    assert.equal(permissionMatches("files.read", "files.write"), false);
    assert.equal(permissionMatches("files.*", "files.read.extra"), true);
  });

  it("manages users and validates role assignments", () => {
    const { security } = setup();
    const alice = security.users.createUser({ id: "alice", name: "Alice", roles: ["admin"] });
    assert.equal(alice.id, "alice");
    assert.deepEqual(alice.roles, ["admin"]);
    assert.equal(alice.disabled, false);
    assert.equal(security.users.getUser("alice")?.name, "Alice");
    assert.throws(() => security.users.createUser({ id: "alice", name: "Again" }), code("SEC_USER_EXISTS"));
    assert.throws(() => security.users.createUser({ name: "Bad", roles: ["missing"] }), code("SEC_ROLE_NOT_FOUND"));
    assert.throws(() => security.users.createUser({ name: "" }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.users.createUser({ id: "bad id", name: "Bad" }), code("SEC_INVALID_OPTION"));
    const generated = security.users.createUser({ name: "Generated" });
    assert.match(generated.id, /^user-/);
    assert.deepEqual(generated.roles, []);

    assert.deepEqual(security.users.assignRole("alice", "user").roles, ["admin", "user"]);
    assert.deepEqual(security.users.assignRole("alice", "user").roles, ["admin", "user"]);
    assert.deepEqual(security.users.revokeRole("alice", "user").roles, ["admin"]);
    assert.throws(() => security.users.assignRole("alice", "missing"), code("SEC_ROLE_NOT_FOUND"));
    const disabled = security.users.updateUser("alice", { disabled: true, name: "Alice B" });
    assert.equal(disabled.disabled, true);
    assert.equal(disabled.name, "Alice B");
    assert.throws(() => security.users.updateUser("nobody", { name: "X" }), code("SEC_USER_NOT_FOUND"));
    assert.throws(() => security.users.updateUser("alice", { disabled: "yes" as never }), code("SEC_INVALID_OPTION"));
    assert.equal(security.users.deleteUser("alice"), true);
    assert.equal(security.users.deleteUser("alice"), false);
    assert.ok(security.audit.list({ type: "user" }).length >= 4);
  });
});

describe("security: sessions and permissions", () => {
  it("creates, authenticates, expires and revokes sessions", () => {
    const { security, tick, memory } = setup();
    security.users.createUser({ id: "alice", name: "Alice", roles: ["user"] });
    const { token, session } = security.createSession("alice");
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.equal(session.userId, "alice");
    assert.equal(session.createdAt, "2026-03-01T08:00:00.000Z");
    assert.equal(session.expiresAt, "2026-03-01T08:00:10.000Z");
    assert.deepEqual(security.authenticate(token), session);
    assert.deepEqual(security.listSessions("alice"), [session]);
    assert.equal(security.listSessions().length, 1);
    assert.equal(JSON.stringify(security.listSessions()).includes(token), false);
    assert.throws(() => security.authenticate("bad-token"), code("SEC_AUTHENTICATION_FAILED"));
    assert.throws(() => security.authenticate(""), code("SEC_AUTHENTICATION_FAILED"));
    assert.throws(() => security.createSession("nobody"), code("SEC_USER_NOT_FOUND"));

    tick(5_000);
    assert.deepEqual(security.authenticate(token), session);
    tick(5_000);
    assert.throws(() => security.authenticate(token), code("SEC_AUTHENTICATION_FAILED"));

    const second = security.createSession("alice");
    assert.equal(security.revokeSession(second.session.id), true);
    assert.equal(security.revokeSession(second.session.id), false);
    assert.throws(() => security.authenticate(second.token), code("SEC_AUTHENTICATION_FAILED"));

    security.users.updateUser("alice", { disabled: true });
    assert.throws(() => security.createSession("alice"), code("SEC_AUTHENTICATION_FAILED"));
    const third = (() => {
      security.users.updateUser("alice", { disabled: false });
      const created = security.createSession("alice");
      security.users.updateUser("alice", { disabled: true });
      return created;
    })();
    assert.throws(() => security.authenticate(third.token), code("SEC_AUTHENTICATION_FAILED"));
    assert.equal(JSON.stringify(memory.entries).includes(token), false);
    assert.ok(security.audit.list({ type: "session", success: false }).length >= 3);
  });

  it("checks and authorizes user permissions with audit records", () => {
    const { security } = setup();
    security.users.createUser({ id: "editor", name: "Editor", roles: ["user"] });
    security.users.createUser({ id: "viewer", name: "Viewer", roles: ["viewer"] });
    security.users.createUser({ id: "root", name: "Root", roles: ["admin"] });
    security.users.createUser({ id: "blocked", name: "Blocked", roles: ["user"], disabled: true });
    security.users.createUser({ id: "empty", name: "Empty" });

    assert.deepEqual(security.permissionsForUser("editor").sort(), ["ai.use", "cloud.manage", "connectors.execute", "files.delete", "files.read", "files.write", "projects.manage", "system.confirm", "workflow.manage", "workflow.run"]);
    assert.equal(security.hasPermission("editor", "files.write"), true);
    assert.equal(security.hasPermission("viewer", "files.write"), false);
    assert.equal(security.hasPermission("root", "security.manage"), true);
    assert.equal(security.hasPermission("blocked", "files.read"), false);
    assert.deepEqual(security.permissionsForUser("blocked"), []);
    assert.equal(security.hasPermission("empty", "files.read"), false);
    assert.throws(() => security.hasPermission("nobody", "files.read"), code("SEC_USER_NOT_FOUND"));
    assert.throws(() => security.hasPermission("editor", "INVALID"), code("SEC_INVALID_OPTION"));

    security.authorizeUser("editor", "files.write", { operation: "files.write", resource: "/tmp/a" });
    assert.throws(
      () => security.authorizeUser("viewer", "files.write", { operation: "files.write", resource: "/tmp/a" }),
      (error: unknown) =>
        isNexusError(error, "SEC_PERMISSION_DENIED") &&
        error.details["userId"] === "viewer" &&
        error.details["permission"] === "files.write",
    );
    assert.throws(() => security.authorizeUser("blocked", "files.read"), code("SEC_PERMISSION_DENIED"));
    const denied = security.audit.list({ type: "authorization", success: false });
    assert.equal(denied.length, 2);
    assert.equal(denied[0]?.actor, "viewer");
    assert.equal(security.audit.list({ type: "authorization", success: true }).length, 1);
  });

  it("registers modules and checks module permissions", () => {
    const { security } = setup();
    const info = security.registerModule("connectors.blender", ["files.read", "connectors.execute"]);
    assert.deepEqual(info, { moduleId: "connectors.blender", permissions: ["files.read", "connectors.execute"] });
    assert.throws(() => security.registerModule("connectors.blender", []), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.registerModule("Bad Module", []), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.registerModule("ai.openai", ["Bad Perm"]), code("SEC_INVALID_OPTION"));
    security.registerModule("workflow.engine", ["files.*"]);
    assert.deepEqual(security.listModules().map((module) => module.moduleId), ["connectors.blender", "workflow.engine"]);
    assert.equal(security.getModule("connectors.blender")?.permissions.length, 2);
    assert.equal(security.hasModulePermission("connectors.blender", "files.read"), true);
    assert.equal(security.hasModulePermission("connectors.blender", "files.delete"), false);
    assert.equal(security.hasModulePermission("unknown", "files.read"), false);
    assert.equal(security.hasModulePermission("workflow.engine", "files.delete"), true);

    security.authorizeModule("connectors.blender", "files.read", { operation: "files.read" });
    assert.throws(
      () => security.authorizeModule("connectors.blender", "files.delete", { operation: "files.delete" }),
      (error: unknown) => isNexusError(error, "SEC_MODULE_DENIED") && error.details["moduleId"] === "connectors.blender",
    );
    assert.throws(() => security.authorizeModule("ai.missing", "files.read"), code("SEC_MODULE_DENIED"));
    assert.throws(() => security.authorizeModule("connectors.blender", "bad!"), code("SEC_INVALID_OPTION"));
    assert.equal(security.unregisterModule("connectors.blender"), true);
    assert.equal(security.unregisterModule("connectors.blender"), false);
    assert.throws(() => security.authorizeModule("connectors.blender", "files.read"), code("SEC_MODULE_DENIED"));
    assert.ok(security.audit.list({ type: "module", success: false }).length >= 2);
  });
});

describe("security: confirmations and execute", () => {
  it("requires explicit confirmation for destructive operations", async () => {
    const { security, tick } = setup();
    const alice = actor(security, "alice", ["user"]);
    let calls = 0;
    const run = (confirmationId?: string) =>
      security.execute({
        sessionToken: alice.token,
        permission: "files.delete",
        operation: "files.delete",
        resource: "/projects/demo.blend",
        destructive: true,
        ...(confirmationId === undefined ? {} : { confirmationId }),
        action: () => {
          calls += 1;
          return "deleted";
        },
      });

    await assert.rejects(run(), code("SEC_CONFIRMATION_REQUIRED"));
    assert.equal(calls, 0);

    const pending = security.requestConfirmation({
      operation: "files.delete",
      resource: "/projects/demo.blend",
      requestedBy: "alice",
      reason: "Remove old render",
    });
    assert.equal(pending.status, "pending");
    assert.equal(pending.requestedBy, "alice");
    assert.equal(security.getConfirmation(pending.id)?.status, "pending");
    assert.equal(security.listConfirmations().length, 1);
    await assert.rejects(run(pending.id), code("SEC_CONFIRMATION_INVALID"));
    assert.equal(calls, 0);

    const approved = security.approveConfirmation(pending.id, "alice");
    assert.equal(approved.status, "approved");
    assert.equal(approved.decidedBy, "alice");
    assert.throws(() => security.approveConfirmation(pending.id, "alice"), code("SEC_CONFIRMATION_INVALID"));
    assert.equal(await run(pending.id), "deleted");
    assert.equal(calls, 1);
    assert.equal(security.getConfirmation(pending.id), undefined);
    await assert.rejects(run(pending.id), code("SEC_CONFIRMATION_INVALID"));
    assert.equal(calls, 1);

    const second = security.requestConfirmation({
      operation: "files.delete",
      resource: "/projects/demo.blend",
      requestedBy: "alice",
    });
    security.approveConfirmation(second.id, "alice");
    await assert.rejects(run("cfm-unknown"), code("SEC_CONFIRMATION_INVALID"));
    assert.equal(security.getConfirmation(second.id)?.status, "approved");
  });

  it("rejects wrong operation, resource, requester, approver or expired confirmations", async () => {
    const { security, tick } = setup();
    const alice = actor(security, "alice", ["user"]);
    const viewer = actor(security, "viewer", ["viewer"]);
    const request = (resource: string | undefined = "/projects/demo.blend") =>
      security.requestConfirmation({ operation: "files.delete", ...(resource === undefined ? {} : { resource }), requestedBy: "alice" });

    const wrongOperation = request();
    security.approveConfirmation(wrongOperation.id, "alice");
    await assert.rejects(
      security.execute({
        sessionToken: alice.token,
        permission: "files.delete",
        operation: "files.move",
        resource: "/projects/demo.blend",
        destructive: true,
        confirmationId: wrongOperation.id,
        action: () => "never",
      }),
      code("SEC_CONFIRMATION_INVALID"),
    );
    assert.equal(security.getConfirmation(wrongOperation.id)?.status, "approved");

    const wrongResource = request();
    security.approveConfirmation(wrongResource.id, "alice");
    await assert.rejects(
      security.execute({
        sessionToken: alice.token,
        permission: "files.delete",
        operation: "files.delete",
        resource: "/projects/other.blend",
        destructive: true,
        confirmationId: wrongResource.id,
        action: () => "never",
      }),
      code("SEC_CONFIRMATION_INVALID"),
    );

    const wrongActor = request();
    security.approveConfirmation(wrongActor.id, "alice");
    await assert.rejects(
      security.execute({
        sessionToken: viewer.token,
        permission: "files.delete",
        operation: "files.delete",
        resource: "/projects/demo.blend",
        destructive: true,
        confirmationId: wrongActor.id,
        action: () => "never",
      }),
      code("SEC_PERMISSION_DENIED"),
    );

    const denied = request();
    assert.equal(security.denyConfirmation(denied.id, "alice").status, "denied");
    await assert.rejects(
      security.execute({
        sessionToken: alice.token,
        permission: "files.delete",
        operation: "files.delete",
        resource: "/projects/demo.blend",
        destructive: true,
        confirmationId: denied.id,
        action: () => "never",
      }),
      code("SEC_CONFIRMATION_INVALID"),
    );

    const expired = request();
    security.approveConfirmation(expired.id, "alice");
    tick(20_000);
    const freshToken = security.createSession("alice").token;
    await assert.rejects(
      security.execute({
        sessionToken: freshToken,
        permission: "files.delete",
        operation: "files.delete",
        resource: "/projects/demo.blend",
        destructive: true,
        confirmationId: expired.id,
        action: () => "never",
      }),
      code("SEC_CONFIRMATION_EXPIRED"),
    );
    assert.equal(security.getConfirmation(expired.id)?.status, "expired");
    assert.throws(() => security.approveConfirmation(request().id, "viewer"), code("SEC_PERMISSION_DENIED"));

    const other = request();
    security.users.createUser({ id: "root", name: "Root", roles: ["admin"] });
    assert.equal(security.approveConfirmation(other.id, "root").decidedBy, "root");
  });

  it("runs authorized operations and records results and failures", async () => {
    const { security, memory } = setup();
    const editor = actor(security, "editor", ["user"]);
    const viewer = actor(security, "viewer", ["viewer"]);
    let ran = 0;

    assert.equal(
      await security.execute({
        sessionToken: editor.token,
        permission: "projects.manage",
        operation: "project.rename",
        resource: "p1",
        action: () => {
          ran += 1;
          return 42;
        },
      }),
      42,
    );
    assert.equal(ran, 1);

    await assert.rejects(
      security.execute({
        sessionToken: viewer.token,
        permission: "projects.manage",
        operation: "project.rename",
        action: () => {
          ran += 1;
          return "no";
        },
      }),
      code("SEC_PERMISSION_DENIED"),
    );
    assert.equal(ran, 1);

    security.registerModule("connectors.blender", ["files.write"]);
    assert.equal(
      await security.execute({
        moduleId: "connectors.blender",
        permission: "files.write",
        operation: "file.write",
        resource: "/projects/a.blend",
        action: async () => {
          await Promise.resolve();
          return "written";
        },
      }),
      "written",
    );
    await assert.rejects(
      security.execute({
        moduleId: "connectors.blender",
        permission: "files.delete",
        operation: "file.delete",
        action: () => "no",
      }),
      code("SEC_MODULE_DENIED"),
    );

    const failure = new NexusError("SEC_OPERATION_FAILED", "disk full for token=supersecret");
    await assert.rejects(
      security.execute({
        sessionToken: editor.token,
        permission: "files.write",
        operation: "file.write",
        resource: "/projects/a.blend",
        action: () => {
          throw failure;
        },
      }),
      (error: unknown) => error === failure,
    );
    const failedEvent = security.audit.list({ action: "operation.failed" })[0];
    assert.equal(failedEvent?.success, false);
    assert.equal(failedEvent?.severity, "critical");
    assert.equal(failedEvent?.actor, "editor");
    assert.equal(failedEvent?.details["errorMessage"], "disk full for token=[REDACTED]");
    assert.equal(JSON.stringify(security.audit.list()).includes("supersecret"), false);
    assert.equal(JSON.stringify(memory.entries).includes("supersecret"), false);

    await assert.rejects(
      security.execute({ sessionToken: editor.token, moduleId: "connectors.blender", permission: "files.read", operation: "x", action: () => 1 } as never),
      code("SEC_INVALID_OPTION"),
    );
    await assert.rejects(
      security.execute({ permission: "files.read", operation: "x", action: () => 1 } as never),
      code("SEC_INVALID_OPTION"),
    );
    await assert.rejects(
      security.execute({ sessionToken: "bad", permission: "files.read", operation: "x", action: () => 1 }),
      code("SEC_AUTHENTICATION_FAILED"),
    );
    await assert.rejects(
      security.execute({ sessionToken: editor.token, permission: "files.read", operation: "", action: () => 1 }),
      code("SEC_INVALID_OPTION"),
    );
    await assert.rejects(
      security.execute({ sessionToken: editor.token, permission: "files.read", operation: "x", destructive: true, action: () => 1 }),
      code("SEC_CONFIRMATION_REQUIRED"),
    );
  });

  it("writes redacted audit records, supports queries and emits events", () => {
    const { security, events, tick } = setup();
    const first = security.audit.record({
      type: "file",
      actor: "alice",
      action: "file.write",
      resource: "/tmp/report.txt",
      success: true,
      message: "Wrote report with token=abc123",
      details: { password: "hunter2", nested: { apiKey: "sk-1234567890" } },
    });
    tick();
    security.audit.record({
      type: "system",
      severity: "critical",
      actor: "system",
      action: "system.error",
      success: false,
      message: "Something failed",
    });
    assert.equal(first.message, "Wrote report with token=[REDACTED]");
    assert.equal(first.details["password"], "[REDACTED]");
    assert.deepEqual(first.details["nested"], { apiKey: "[REDACTED]" });
    assert.equal(security.audit.get(first.id), first);
    assert.equal(security.audit.get("missing"), undefined);
    assert.equal(security.audit.count(), 2);
    assert.deepEqual(security.audit.list({ type: "file" }).map((event) => event.id), [first.id]);
    assert.equal(security.audit.list({ severity: "critical" }).length, 1);
    assert.equal(security.audit.list({ actor: "alice" }).length, 1);
    assert.equal(security.audit.list({ action: "system.error" }).length, 1);
    assert.equal(security.audit.list({ success: false }).length, 1);
    assert.equal(security.audit.list({ text: "hunter2" }).length, 0);
    assert.equal(security.audit.list({ text: "report" }).length, 1);
    assert.deepEqual(security.audit.list({ limit: 1, offset: 1 }).map((event) => event.action), ["system.error"]);
    assert.throws(() => security.audit.list({ type: "bad" as never }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.audit.list({ limit: 0 }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.audit.list({ offset: -1 }), code("SEC_INVALID_OPTION"));
    assert.throws(() => security.audit.record({ type: "system", actor: "", action: "x", success: true, message: "x" }), code("SEC_INVALID_OPTION"));
    assert.equal(events.length, 2);
  });

  it("integrates with NEXUS CORE as a module", async () => {
    const memory = createMemorySink();
    const logger = new Logger({ level: "debug", sinks: [memory.sink] });
    const core = createCore({ name: "security-test", logger });
    const seen: unknown[] = [];
    let manager: SecurityManager | undefined;
    core.events.on("security:event", (event) => {
      seen.push(event);
    });
    core.register(
      createSecurityModule({
        sessionTtlMs: 60_000,
        onReady: (created) => {
          manager = created;
          created.users.createUser({ id: "alice", name: "Alice", roles: ["admin"] });
        },
      }),
    );
    await core.start();
    assert.ok(core.hasModule("security"));
    assert.ok(manager !== undefined);
    const created = manager.createSession("alice");
    assert.equal(manager.authenticate(created.token).userId, "alice");
    assert.ok(seen.length > 0);
    assert.ok(manager.audit.list({ action: "security.initialized" }).length === 1);
    await core.stop();
    assert.throws(() => manager?.authenticate(created.token), code("SEC_AUTHENTICATION_FAILED"));
    assert.ok(manager.audit.list({ action: "security.disposed" }).length === 1);
    assert.equal(manager.listSessions().length, 0);

    const custom = createSecurityModule({ id: "security.custom" });
    assert.equal(custom.id, "security.custom");
    assert.equal(custom.dependencies, undefined);
  });
});
