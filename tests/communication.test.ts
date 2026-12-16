import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  assertMessageStructure,
  createCommunicationManager,
  MESSAGE_TYPES,
  validateMessage,
} from "../core/communication/index.ts";
import type {
  CommunicationHandle,
  CommunicationManagerOptions,
  NexusMessage,
  SendMessageInput,
} from "../core/communication/index.ts";
import { createMemorySink, createRedactor, isNexusError, Logger, NexusError, REDACTED, type NexusErrorCode } from "../core/engine/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

const fixedClock = () => new Date("2026-12-16T10:00:00.000Z");

function setup(options: CommunicationManagerOptions = {}) {
  const memory = createMemorySink();
  const logger = new Logger({ level: "debug", sinks: [memory.sink], clock: fixedClock });
  const manager = createCommunicationManager({ logger, clock: fixedClock, ...options });
  return { manager, memory, logger };
}

function deferred<T = void>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function validMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    messageId: "msg-1",
    senderId: "ai",
    recipientId: "storage",
    type: "event",
    payload: { value: 1 },
    timestamp: "2026-12-16T10:00:00.000Z",
    metadata: {},
    ...overrides,
  };
}

describe("communication: participants", () => {
  it("registers, lists and inspects participants", () => {
    const { manager } = setup();
    const handle = manager.registerParticipant({ id: "storage", permissions: { allowedRecipients: ["ai"] } });
    manager.registerParticipant("ai");
    const other = manager.registerParticipant({ id: "connector.blender" });
    assert.ok(handle instanceof Object);
    assert.equal(handle.id, "storage");
    assert.equal(other.id, "connector.blender");
    assert.deepEqual(manager.listParticipants(), ["storage", "ai", "connector.blender"]);
    assert.equal(manager.hasParticipant("storage"), true);
    assert.equal(manager.hasParticipant("ghost"), false);
    assert.deepEqual(manager.getParticipant("storage"), {
      id: "storage",
      permissions: { allowedRecipients: ["ai"] },
    });
    assert.equal(manager.getParticipant("ghost"), undefined);
    assert.ok(Object.isFrozen(manager.getParticipant("storage")?.permissions));
  });

  it("rejects invalid participant registrations", () => {
    const { manager } = setup();
    for (const bad of [null, "Bad Id", "", 42, {}, { id: "Bad" }, { id: "a".repeat(129) }]) {
      assert.throws(() => manager.registerParticipant(bad as never), code("COMM_PARTICIPANT_INVALID"), JSON.stringify(bad));
    }
    assert.throws(() => manager.registerParticipant({ id: "ai", handler: "no" as never }), code("COMM_PARTICIPANT_INVALID"));
    assert.throws(() => manager.registerParticipant({ id: "ai", handlers: "no" as never }), code("COMM_PARTICIPANT_INVALID"));
    assert.throws(() => manager.registerParticipant({ id: "ai", handlers: [() => {}, "no" as never] }), code("COMM_PARTICIPANT_INVALID"));
    assert.throws(
      () => manager.registerParticipant({ id: "ai", permissions: { allowedRecipients: "storage" as never } }),
      code("COMM_PARTICIPANT_INVALID"),
    );
    assert.throws(
      () => manager.registerParticipant({ id: "ai", permissions: { allowedRecipients: ["Bad"] } }),
      code("COMM_PARTICIPANT_INVALID"),
    );
    assert.throws(
      () => manager.registerParticipant({ id: "ai", permissions: { allowedTypes: ["bogus" as never] } }),
      code("COMM_PARTICIPANT_INVALID"),
    );
    assert.throws(
      () => manager.registerParticipant({ id: "ai", permissions: { allowBroadcast: "yes" as never } }),
      code("COMM_PARTICIPANT_INVALID"),
    );
    assert.throws(
      () => manager.registerParticipant({ id: "ai", permissions: { allowedChannels: ["Bad Channel"] } }),
      code("COMM_PARTICIPANT_INVALID"),
    );
    assert.throws(
      () => manager.registerParticipant({ id: "ai", permissions: { unknown: true } as never }),
      code("COMM_PARTICIPANT_INVALID"),
    );
    assert.deepEqual(manager.listParticipants(), []);
  });

  it("rejects duplicate participants", () => {
    const { manager } = setup();
    manager.registerParticipant("storage");
    assert.throws(() => manager.registerParticipant("storage"), code("COMM_PARTICIPANT_DUPLICATE"));
    assert.throws(() => manager.registerParticipant({ id: "storage" }), code("COMM_PARTICIPANT_DUPLICATE"));
    assert.equal(manager.listParticipants().length, 1);
  });

  it("unregisters participants and rejects unknown ids", () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "storage", handler: () => {} });
    const handle = manager.handle("storage");
    assert.equal(handle.id, "storage");
    manager.unregisterParticipant("storage");
    assert.equal(manager.hasParticipant("storage"), false);
    assert.throws(() => manager.unregisterParticipant("storage"), code("COMM_PARTICIPANT_NOT_FOUND"));
    assert.throws(() => manager.unregisterParticipant("Bad Id"), code("COMM_PARTICIPANT_INVALID"));
    assert.throws(() => manager.onMessage("storage", () => {}), code("COMM_PARTICIPANT_NOT_FOUND"));
    assert.doesNotThrow(() => manager.registerParticipant("storage"));
  });

  it("removes handlers and stops delivery after unregistration", async () => {
    const { manager } = setup();
    let calls = 0;
    manager.registerParticipant({
      id: "storage",
      handler: () => {
        calls += 1;
      },
    });
    manager.registerParticipant("ai");
    await manager.send("ai", { recipientId: "storage", payload: "one" });
    assert.equal(calls, 1);
    manager.unregisterParticipant("storage");
    await assert.rejects(manager.send("ai", { recipientId: "storage", payload: "two" }), code("COMM_RECIPIENT_UNKNOWN"));
    assert.equal(calls, 1);
  });

  it("adds handlers with onMessage and unsubscribes safely", async () => {
    const { manager } = setup();
    const received: unknown[] = [];
    manager.registerParticipant("storage");
    manager.registerParticipant("ai");
    const off = manager.onMessage("storage", (msg) => {
      received.push(msg.payload);
    });
    assert.throws(() => manager.onMessage("storage", "no" as never), code("COMM_MESSAGE_INVALID"));
    await manager.send("ai", { recipientId: "storage", payload: 1 });
    off();
    off();
    await assert.rejects(manager.send("ai", { recipientId: "storage", payload: 2 }), code("COMM_NO_HANDLER"));
    assert.deepEqual(received, [1]);
  });
});

describe("communication: message sending and format", () => {
  it("delivers a message with the full unified format", async () => {
    const { manager } = setup();
    const received: NexusMessage[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => received.push(msg) });
    manager.registerParticipant("ai");
    const result = await manager.send("ai", {
      recipientId: "storage",
      payload: { path: "/project/a.blend" },
      metadata: { priority: 1 },
      correlationId: "corr-1",
    });
    assert.equal(result.delivered, 1);
    assert.deepEqual(result.errors, []);
    assert.equal(received.length, 1);
    const message = received[0] as NexusMessage;
    assert.equal(message, result.message);
    assert.equal(typeof message.messageId, "string");
    assert.ok(message.messageId.length > 0);
    assert.equal(message.senderId, "ai");
    assert.equal(message.recipientId, "storage");
    assert.equal(message.type, "event");
    assert.deepEqual(message.payload, { path: "/project/a.blend" });
    assert.equal(message.timestamp, "2026-12-16T10:00:00.000Z");
    assert.deepEqual(message.metadata, { priority: 1 });
    assert.equal(message.correlationId, "corr-1");
    assert.ok(Object.isFrozen(message));
    assert.ok(Object.isFrozen(message.metadata));
    assert.doesNotThrow(() => assertMessageStructure(message));
  });

  it("assigns fresh message ids and the current timestamp on every send", async () => {
    let counter = 0;
    const { manager } = setup({ generateId: () => `id-${++counter}` });
    const received: NexusMessage[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => received.push(msg) });
    manager.registerParticipant("ai");
    await manager.send("ai", { recipientId: "storage", payload: 1 });
    await manager.send("ai", { recipientId: "storage", payload: 2 });
    assert.deepEqual(received.map((m) => m.messageId), ["id-1", "id-2"]);
    assert.equal(received[0]?.timestamp, "2026-12-16T10:00:00.000Z");
    assert.equal(received[1]?.type, "event");
  });

  it("routes messages only to the addressed recipient", async () => {
    const { manager } = setup();
    const storage: unknown[] = [];
    const ai: unknown[] = [];
    const workflow: unknown[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => storage.push(msg.payload) });
    manager.registerParticipant({ id: "ai", handler: (msg) => ai.push(msg.payload) });
    manager.registerParticipant({ id: "workflow", handler: (msg) => workflow.push(msg.payload) });
    await manager.send("ai", { recipientId: "storage", payload: "for-storage" });
    await manager.send("storage", { recipientId: "workflow", payload: "for-workflow" });
    assert.deepEqual(storage, ["for-storage"]);
    assert.deepEqual(workflow, ["for-workflow"]);
    assert.deepEqual(ai, []);
  });

  it("delivers to every handler of a participant and isolates failures", async () => {
    const { manager, memory } = setup();
    const reported: string[] = [];
    const failing = createCommunicationManager({
      logger: new Logger({ level: "debug", sinks: [memory.sink] }),
      onHandlerError: (error, message) => {
        reported.push(`${error.code}:${message.messageId}`);
        throw new Error("hook broke");
      },
    });
    failing.registerParticipant("ai");
    failing.registerParticipant({
      id: "storage",
      handlers: [
        () => {
          throw new Error("first failed with password=hunter2");
        },
        () => {},
        () => {
          throw new Error("third failed");
        },
      ],
    });
    const result = await failing.send("ai", { recipientId: "storage", payload: "x" });
    assert.equal(result.delivered, 1);
    assert.equal(result.errors.length, 2);
    assert.equal(result.errors[0]?.code, "COMM_DELIVERY_FAILED");
    assert.equal(reported.length, 2);
    assert.ok(reported[0]?.startsWith("COMM_DELIVERY_FAILED:"));
    assert.ok(!(result.errors[0]?.message ?? "").includes("hunter2"));
    assert.ok((result.errors[0]?.message ?? "").includes(REDACTED));
    assert.ok(!JSON.stringify(memory.entries).includes("hunter2"));
  });

  it("redacts sensitive payload, metadata and log data", async () => {
    const { manager, memory } = setup();
    const received: NexusMessage[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => received.push(msg) });
    manager.registerParticipant("ai");
    await manager.send("ai", {
      recipientId: "storage",
      payload: {
        user: "oliver",
        password: "hunter2",
        nested: { apiKey: "sk-abcdefghijklmnopqrstuvwx", note: "Authorization: Bearer abc.def-123" },
      },
      metadata: { accessToken: "token-value", safe: true },
    });
    const payload = received[0]?.payload as Record<string, unknown>;
    assert.equal(payload["user"], "oliver");
    assert.equal(payload["password"], REDACTED);
    assert.equal((payload["nested"] as Record<string, unknown>)["apiKey"], REDACTED);
    assert.equal((payload["nested"] as Record<string, unknown>)["note"], `Authorization: ${REDACTED}`);
    assert.deepEqual(received[0]?.metadata, { accessToken: REDACTED, safe: true });
    const logs = JSON.stringify(memory.entries);
    for (const secret of ["hunter2", "token-value", "abc.def-123", "sk-abcdefghijklmnopqrstuvwx"]) {
      assert.ok(!logs.includes(secret), `log leaked ${secret}`);
      assert.ok(!JSON.stringify(received).includes(secret), `message leaked ${secret}`);
    }
  });

  it("rejects unknown sender and recipient", async () => {
    const { manager } = setup();
    manager.registerParticipant("ai");
    await assert.rejects(manager.send("ghost", { recipientId: "ai", payload: 1 }), code("COMM_SENDER_UNKNOWN"));
    await assert.rejects(manager.send("ai", { recipientId: "ghost", payload: 1 }), code("COMM_RECIPIENT_UNKNOWN"));
    await assert.rejects(manager.send("Bad Id", { recipientId: "ai", payload: 1 }), code("COMM_MESSAGE_INVALID"));
    await assert.rejects(manager.send("ai", { recipientId: "Bad Id", payload: 1 }), code("COMM_MESSAGE_INVALID"));
  });

  it("rejects recipients without a handler", async () => {
    const { manager } = setup();
    manager.registerParticipant("ai");
    manager.registerParticipant("storage");
    await assert.rejects(manager.send("ai", { recipientId: "storage", payload: 1 }), code("COMM_NO_HANDLER"));
  });

  it("validates message input fields", async () => {
    const { manager } = setup();
    manager.registerParticipant("ai");
    manager.registerParticipant({ id: "storage", handler: () => {} });
    const cases: unknown[] = [
      null,
      "text",
      { recipientId: "storage" },
      { recipientId: "storage", payload: undefined },
      { recipientId: "storage", payload: () => {} },
      { recipientId: "storage", payload: 1, metadata: "no" },
      { recipientId: "storage", payload: 1, metadata: { bad: () => {} } },
      { recipientId: "storage", payload: 1, correlationId: "" },
      { recipientId: "storage", payload: 1, correlationId: "has space" },
      { recipientId: "storage", payload: 1, type: "unknown" },
      { recipientId: "storage", payload: 1, type: "request" },
    ];
    for (const input of cases) {
      await assert.rejects(manager.send("ai", input as never), code("COMM_MESSAGE_INVALID"), JSON.stringify(input));
    }
  });

  it("rejects unmatched responses", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "ai", handler: () => {} });
    manager.registerParticipant({ id: "storage", handler: () => {} });
    await assert.rejects(
      manager.send("storage", { recipientId: "ai", type: "response", payload: 1, correlationId: "missing" }),
      code("COMM_RESPONSE_UNMATCHED"),
    );
    await assert.rejects(
      manager.send("storage", { recipientId: "ai", type: "response", payload: 1 }),
      code("COMM_MESSAGE_INVALID"),
    );
  });
});

describe("communication: validation", () => {
  it("exposes the message types", () => {
    assert.deepEqual([...MESSAGE_TYPES], ["event", "request", "response", "error"]);
  });

  it("validates complete messages and reports missing or invalid fields", () => {
    assert.deepEqual(validateMessage(validMessage()).messageId, "msg-1");
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...validMessage(), messageId: undefined }, "messageId"],
      [{ ...validMessage(), messageId: "has space" }, "messageId"],
      [{ ...validMessage(), senderId: undefined }, "senderId"],
      [{ ...validMessage(), senderId: "Bad" }, "senderId"],
      [{ ...validMessage(), recipientId: undefined }, "recipientId"],
      [{ ...validMessage(), type: "unknown" }, "type"],
      [{ ...validMessage(), payload: undefined }, "payload"],
      [{ ...validMessage(), payload: () => {} }, "payload"],
      [{ ...validMessage(), timestamp: "not a date" }, "timestamp"],
      [{ ...validMessage(), metadata: [] }, "metadata"],
      [{ ...validMessage(), correlationId: 5 }, "correlationId"],
    ];
    for (const [message, field] of cases) {
      assert.throws(
        () => assertMessageStructure(message),
        (error: unknown) => isNexusError(error, "COMM_MESSAGE_INVALID") && error.details["field"] === field,
        field,
      );
    }
    assert.throws(() => validateMessage("no"), code("COMM_MESSAGE_INVALID"));
  });
});

