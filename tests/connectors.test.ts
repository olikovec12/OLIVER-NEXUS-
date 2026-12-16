import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createMemorySink, EventBus, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createSecurityManager } from "../core/security/index.ts";
import { createConnectorManager, type Connector, type ConnectorManifest } from "../modules/connectors/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

type ConnectorEvents = {
  "connector:registered": { id: string; application?: string };
  "connector:unregistered": { id: string };
  "connector:connected": { id: string; at?: string };
  "connector:disconnected": { id: string; at: string };
};

function connectorBus(): EventBus<ConnectorEvents> {
  return new EventBus<ConnectorEvents>();
}

function sample(overrides: Partial<ConnectorManifest> = {}, calls: string[] = []): Connector {
  return {
    manifest: {
      id: "blender",
      name: "Blender",
      version: "1.0.0",
      application: "blender",
      description: "Blender connector",
      operations: [
        { name: "ping" },
        { name: "runScript", description: "Runs a script", destructive: true },
        { name: "fail" },
        { name: "nexus" },
      ],
      ...overrides,
    },
    connect: () => { calls.push("connect"); },
    disconnect: () => { calls.push("disconnect"); },
    health: () => true,
    execute: (operation, input) => {
      calls.push(operation);
      if (operation === "ping") return { pong: input };
      if (operation === "fail") throw new Error("boom");
      if (operation === "nexus") throw new Error("bad");
      return input;
    },
  };
}

describe("connectors: registration and lifecycle", () => {
  it("registers, lists, gets and unregisters connectors", () => {
    const memory = createMemorySink();
    const events = connectorBus();
    const seen: string[] = [];
    events.on("connector:registered", ({ id }) => { seen.push(id); });
    events.on("connector:unregistered", ({ id }) => { seen.push(id); });
    const manager = createConnectorManager({
      logger: new Logger({ level: "debug", sinks: [memory.sink] }),
      events,
      clock: () => new Date("2026-01-01T00:00:00.000Z"),
    });
    const info = manager.register(sample());
    assert.equal(info.state, "registered");
    assert.equal(info.manifest.id, "blender");
    assert.equal(manager.has("blender"), true);
    assert.equal(manager.list().length, 1);
    assert.equal(manager.state.blender, "registered");
    assert.throws(() => manager.register(sample()), code("CONN_DUPLICATE"));
    assert.equal(manager.unregister("blender"), true);
    assert.equal(manager.has("blender"), false);
    assert.deepEqual(seen, ["blender", "blender"]);
    assert.throws(() => manager.get("blender"), code("CONN_NOT_FOUND"));
    assert.throws(() => manager.unregister("blender"), code("CONN_NOT_FOUND"));
    assert.throws(() => manager.get(""), code("CONN_INVALID_OPTION"));
    assert.ok(memory.entries.some((entry) => entry.message.includes("Connector registered")));
  });

  it("rejects invalid manifests, connectors and options", () => {
    const manager = createConnectorManager();
    const bad = (manifest: unknown) => () => manager.register({ manifest, execute: () => null } as never);
    assert.throws(bad(null), code("CONN_INVALID"));
    assert.throws(bad({ id: "Bad Id", name: "x", version: "1", application: "a", operations: [] }), code("CONN_INVALID"));
    assert.throws(bad({ id: "x", name: "", version: "1", application: "a", operations: [] }), code("CONN_INVALID"));
    assert.throws(bad({ id: "x", name: "X", version: "1", application: "a", operations: "no" }), code("CONN_INVALID"));
    assert.throws(bad({ id: "x", name: "X", version: "1", application: "a", operations: [{ name: "op" }, { name: "op" }] }), code("CONN_INVALID"));
    assert.throws(bad({ id: "x", name: "X", version: "1", application: "a", operations: [{ name: "bad op" }] }), code("CONN_INVALID"));
    assert.throws(bad({ id: "x", name: "X", version: "1", application: "a", operations: [{ name: "op", destructive: "yes" }] }), code("CONN_INVALID"));
    assert.throws(() => manager.register({ manifest: sample().manifest, execute: () => null, connect: "no" } as never), code("CONN_INVALID"));
    assert.throws(() => manager.register(null as never), code("CONN_INVALID"));
    assert.throws(() => createConnectorManager({ logger: {} as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createConnectorManager({ clock: "no" as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createConnectorManager({ config: "no" as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createConnectorManager(null as never), code("CONN_INVALID_OPTION"));
  });

  it("connects, disconnects and guards state transitions", async () => {
    const calls: string[] = [];
    const events = connectorBus();
    const emitted: string[] = [];
    events.on("connector:connected", ({ id }) => { emitted.push(`connected:${id}`); });
    events.on("connector:disconnected", ({ id }) => { emitted.push(`disconnected:${id}`); });
    const manager = createConnectorManager({ events, clock: () => new Date("2026-02-02T03:04:05.000Z") });
    manager.register(sample({}, calls));

    await assert.rejects(manager.disconnect("blender"), code("CONN_INVALID_STATE"));
    await assert.rejects(manager.execute("blender", "ping", null), code("CONN_NOT_CONNECTED"));

    const connected = await manager.connect("blender");
    assert.equal(connected.state, "connected");
    assert.equal(connected.connectedAt, "2026-02-02T03:04:05.000Z");
    await assert.rejects(manager.connect("blender"), code("CONN_INVALID_STATE"));
    assert.equal(await manager.health("blender"), true);
    assert.throws(() => manager.unregister("blender"), code("CONN_INVALID_STATE"));

    const result = await manager.execute("blender", "ping", { key: "value" });
    assert.deepEqual(result, { pong: { key: "value" } });
    await assert.rejects(manager.execute("blender", "missing", null), code("CONN_OPERATION_UNKNOWN"));

    const disconnected = await manager.disconnect("blender");
    assert.equal(disconnected.state, "disconnected");
    assert.equal(disconnected.connectedAt, undefined);
    assert.equal(await manager.health("blender"), false);
    assert.deepEqual(calls, ["connect", "ping", "disconnect"]);
    assert.deepEqual(emitted, ["connected:blender", "disconnected:blender"]);
  });

  it("maps connect, disconnect and execution failures to connector errors", async () => {
    const manager = createConnectorManager();
    manager.register({
      manifest: sample().manifest,
      connect: () => { throw new Error("no app"); },
      execute: () => { throw new Error("crash"); },
    });
    await assert.rejects(manager.connect("blender"), code("CONN_CONNECTION_FAILED"));
    assert.equal(manager.get("blender").state, "error");
    assert.ok(manager.get("blender").lastError?.includes("no app"));

    const manager2 = createConnectorManager();
    manager2.register(sample());
    await manager2.connect("blender");
    await assert.rejects(manager2.execute("blender", "fail", null), code("CONN_EXECUTION_FAILED"));
    assert.ok(manager2.get("blender").lastError?.includes("boom"));

    const manager3 = createConnectorManager();
    manager3.register({
      manifest: sample().manifest,
      connect: () => {},
      disconnect: () => { throw new Error("stuck"); },
      execute: () => null,
    });
    await manager3.connect("blender");
    await assert.rejects(manager3.disconnect("blender"), code("CONN_CONNECTION_FAILED"));
    assert.equal(manager3.get("blender").state, "error");
  });

  it("returns timing information and runs health safely", async () => {
    let now = Date.parse("2026-01-01T00:00:00.000Z");
    const manager = createConnectorManager({ clock: () => new Date((now += 250)) });
    manager.register({
      ...sample(),
      execute: () => "ok",
      health: () => { throw new Error("unhealthy"); },
    });
    await manager.connect("blender");
    const time = await manager.execute("blender", "ping", undefined);
    assert.equal(time, "ok");
    assert.equal(await manager.health("blender"), false);
  });
});

describe("connectors: security integration", () => {
  it("enforces user permissions and explicit confirmation for destructive operations", async () => {
    let now = Date.parse("2026-03-01T08:00:00.000Z");
    const clock = () => new Date(now);
    const security = createSecurityManager({ clock, confirmationTtlMs: 10_000 });
    security.users.createUser({ id: "alice", name: "Alice", roles: ["admin"] });
    security.users.createUser({ id: "viewer", name: "Viewer", roles: ["viewer"] });
    const alice = security.createSession("alice").token;
    const viewer = security.createSession("viewer").token;
    const manager = createConnectorManager({ security, clock });
    manager.register(sample());
    await manager.connect("blender");

    assert.deepEqual(await manager.execute("blender", "ping", "hi", { sessionToken: alice }), { pong: "hi" });
    await assert.rejects(manager.execute("blender", "ping", "hi", { sessionToken: viewer }), code("SEC_PERMISSION_DENIED"));

    await assert.rejects(
      manager.execute("blender", "runScript", "x", { sessionToken: alice }),
      code("SEC_CONFIRMATION_REQUIRED"),
    );
    const pending = security.requestConfirmation({
      operation: "connector.blender.runScript",
      resource: "scene.blend",
      requestedBy: "alice",
      reason: "Run script",
    });
    security.approveConfirmation(pending.id, "alice");
    now += 1000;
    const output = await manager.execute("blender", "runScript", { code: "1+1" }, {
      sessionToken: alice,
      confirmationId: pending.id,
      resource: "scene.blend",
    });
    assert.deepEqual(output, { code: "1+1" });
    await assert.rejects(
      manager.execute("blender", "runScript", "again", { sessionToken: alice, confirmationId: pending.id, resource: "scene.blend" }),
      code("SEC_CONFIRMATION_INVALID"),
    );
    assert.equal(security.audit.list({ action: "operation.completed" }).length >= 2, true);
    security.dispose();
  });
});
