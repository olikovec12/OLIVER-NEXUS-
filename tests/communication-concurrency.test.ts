import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createCommunicationManager } from "../core/communication/index.ts";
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

describe("communication: timeouts", () => {
  it("rejects a request after the timeout and cleans it up", async () => {
    const { manager, memory } = setup();
    const gate = deferred<string>();
    let completed = false;
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({
      id: "responder",
      handler: async () => {
        const value = await gate.promise;
        completed = true;
        return value;
      },
    });
    const pending = manager.request("requester", { recipientId: "responder", payload: 1, correlationId: "slow" }, { timeoutMs: 15 });
    assert.equal(manager.pendingRequestCount, 1);
    await assert.rejects(pending, (error: unknown) => {
      assert.ok(isNexusError(error, "COMM_REQUEST_TIMEOUT"));
      assert.equal(error.details["correlationId"], "slow");
      assert.equal(error.details["timeoutMs"], 15);
      assert.equal(error.details["responderId"], "responder");
      return true;
    });
    assert.equal(manager.pendingRequestCount, 0);
    gate.resolve("late answer");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(completed, true);
    assert.equal(manager.pendingRequestCount, 0);
    assert.ok(memory.entries.some((entry) => entry.message.includes("Request timed out")));
  });

  it("uses the configured default request timeout", async () => {
    const { manager } = setup({ requestTimeoutMs: 10 });
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "responder", handler: () => new Promise(() => {}) });
    await assert.rejects(manager.request("requester", { recipientId: "responder", payload: 1 }), code("COMM_REQUEST_TIMEOUT"));
    assert.equal(manager.pendingRequestCount, 0);
  });

  it("rejects invalid manager options", () => {
    assert.throws(() => createCommunicationManager({ requestTimeoutMs: 0 }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ requestTimeoutMs: Number.NaN }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager(null as never), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ logger: {} as never }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ redactor: "no" as never }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ clock: "no" as never }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ generateId: "no" as never }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ onHandlerError: "no" as never }), code("COMM_INVALID_OPTION"));
    assert.throws(() => createCommunicationManager({ channels: {} as never }), code("COMM_INVALID_OPTION"));
  });
});

describe("communication: permissions and authorization", () => {
  it("restricts allowed recipients for send and request", async () => {
    const { manager } = setup();
    const received: unknown[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => received.push(msg.payload) });
    manager.registerParticipant({ id: "ai", handler: (msg) => received.push(msg.payload) });
    manager.registerParticipant({ id: "restricted", permissions: { allowedRecipients: ["storage"] } });
    await assert.doesNotReject(manager.send("restricted", { recipientId: "storage", payload: 1 }));
    await assert.rejects(manager.send("restricted", { recipientId: "ai", payload: 2 }), (error: unknown) => {
      assert.ok(isNexusError(error, "COMM_UNAUTHORIZED"));
      assert.equal(error.details["participantId"], "restricted");
      assert.equal(error.details["recipientId"], "ai");
      return true;
    });
    await assert.doesNotReject(manager.request("restricted", { recipientId: "storage", payload: 3 }));
    await assert.rejects(manager.request("restricted", { recipientId: "ai", payload: 4 }), code("COMM_UNAUTHORIZED"));
    assert.deepEqual(received, [1, 3]);
  });

  it("restricts allowed message types", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "storage", handler: (msg) => msg.payload });
    manager.registerParticipant({ id: "events-only", permissions: { allowedTypes: ["event"] } });
    await assert.doesNotReject(manager.send("events-only", { recipientId: "storage", payload: 1 }));
    await assert.rejects(manager.request("events-only", { recipientId: "storage", payload: 2 }), code("COMM_UNAUTHORIZED"));
    assert.deepEqual(manager.listParticipants(), ["storage", "events-only"]);
  });

  it("allows an empty allowedRecipients list to block every recipient", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "storage", handler: () => {} });
    manager.registerParticipant({ id: "locked", permissions: { allowedRecipients: [] } });
    await assert.rejects(manager.send("locked", { recipientId: "storage", payload: 1 }), code("COMM_UNAUTHORIZED"));
  });
});

describe("communication: concurrent communication", () => {
  it("handles many concurrent sends", async () => {
    const { manager } = setup();
    const received: number[] = [];
    manager.registerParticipant({
      id: "storage",
      handler: async (msg) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        received.push(msg.payload as number);
      },
    });
    manager.registerParticipant("ai");
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, index) => manager.send("ai", { recipientId: "storage", payload: index })),
    );
    assert.equal(results.length, 25);
    for (const result of results) {
      assert.equal(result.delivered, 1);
      assert.equal(result.errors.length, 0);
    }
    assert.equal(new Set(results.map((r) => r.message.messageId)).size, 25);
    assert.deepEqual([...received].sort((a, b) => a - b), Array.from({ length: 25 }, (_, index) => index));
  });

  it("matches concurrent requests to the correct responses", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({
      id: "responder",
      handler: async (msg) => {
        const payload = msg.payload as { id: number; delay: number };
        await new Promise((resolve) => setTimeout(resolve, payload.delay));
        return { id: payload.id, echo: true };
      },
    });
    const requests = Array.from({ length: 15 }, (_, index) =>
      manager.request<{ id: number; echo: boolean }>("requester", {
        recipientId: "responder",
        payload: { id: index, delay: (14 - index) % 5 },
      }),
    );
    const responses = await Promise.all(requests);
    assert.equal(manager.pendingRequestCount, 0);
    responses.forEach((response, index) => {
      assert.deepEqual(response.payload, { id: index, echo: true });
      assert.equal(response.recipientId, "requester");
      assert.equal(response.senderId, "responder");
      assert.equal(response.type, "response");
    });
    assert.equal(new Set(responses.map((response) => response.correlationId)).size, 15);
  });

  it("keeps other requests working when one times out", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({
      id: "responder",
      handler: (msg) => {
        const payload = msg.payload as { slow: boolean; value: string };
        if (!payload.slow) return payload.value;
        return new Promise<string>(() => {});
      },
    });
    const slow = manager.request("requester", { recipientId: "responder", payload: { slow: true, value: "x" } }, { timeoutMs: 15 });
    const fast = manager.request("requester", { recipientId: "responder", payload: { slow: false, value: "fast" } });
    await assert.rejects(slow, code("COMM_REQUEST_TIMEOUT"));
    assert.equal((await fast).payload, "fast");
    assert.equal(manager.pendingRequestCount, 0);
  });

  it("delivers concurrent request and event traffic in both directions", async () => {
    const { manager } = setup();
    const echo = async (msg: NexusMessage) => {
      if (msg.type === "request") return `answer:${String(msg.payload)}`;
      return undefined;
    };
    const events: string[] = [];
    manager.registerParticipant({
      id: "storage",
      handlers: [echo, (msg) => {
        if (msg.type === "event") events.push(`storage:${String(msg.payload)}`);
      }],
    });
    manager.registerParticipant({
      id: "ai",
      handlers: [async (msg) => {
        if (msg.type === "request") return `ai-answer:${String(msg.payload)}`;
        return undefined;
      }, (msg) => {
        if (msg.type === "event") events.push(`ai:${String(msg.payload)}`);
      }],
    });
    const [a1, a2, e1, a3, e2] = await Promise.all([
      manager.request("ai", { recipientId: "storage", payload: "one" }),
      manager.request("storage", { recipientId: "ai", payload: "two" }),
      manager.send("ai", { recipientId: "storage", payload: "event-one" }),
      manager.request("ai", { recipientId: "storage", payload: "three" }),
      manager.send("storage", { recipientId: "ai", payload: "event-two" }),
    ]);
    assert.equal(a1.payload, "answer:one");
    assert.equal(a2.payload, "ai-answer:two");
    assert.equal(e1.delivered, 2);
    assert.equal(a3.payload, "answer:three");
    assert.equal(e2.delivered, 2);
    assert.deepEqual(events, ["storage:event-one", "ai:event-two"]);
    assert.equal(manager.pendingRequestCount, 0);
  });
});

describe("communication: handles and factories", () => {
  it("registerParticipant returns a bound handle", async () => {
    const { manager } = setup();
    const received: unknown[] = [];
    const storage = manager.registerParticipant({
      id: "storage",
      handler: (msg) => {
        received.push(`storage:${String(msg.payload)}`);
      },
    });
    const ai = manager.registerParticipant({ id: "ai" });
    const bridge = manager.registerParticipant({ id: "bridge", handler: () => null });
    manager.createChannel("updates");
    bridge.subscribe("updates", (msg) => received.push(`bridge:${String(msg.payload)}`));

    const result = await ai.send({ recipientId: "storage", payload: "hello" });
    assert.equal(result.message.senderId, "ai");
    assert.equal(result.delivered, 1);

    const reply = await ai.request({ recipientId: "bridge", payload: 1 });
    assert.equal(reply.payload, null);
    assert.equal(reply.senderId, "bridge");

    let handledA = 0;
    const off = bridge.onMessage(() => {
      handledA += 1;
    });
    await ai.send({ recipientId: "bridge", payload: "ping" });
    off();
    assert.equal(handledA, 1);

    await ai.broadcast("updates", { payload: "news" });
    assert.equal(bridge.unsubscribe("updates"), true);
    const afterUnsubscribe = await ai.broadcast("updates", { payload: "more" });
    assert.equal(afterUnsubscribe.delivered, 0);
    assert.deepEqual(received, ["storage:hello", "bridge:news"]);
    assert.equal(storage.id, "storage");

    const handleFromManager: CommunicationHandle = manager.handle("ai");
    assert.equal(handleFromManager.id, "ai");
    const typed = await handleFromManager.request<string>({ recipientId: "storage", payload: 1 });
    assert.equal(typed.senderId, "storage");
    assert.throws(() => manager.handle("ghost"), code("COMM_PARTICIPANT_NOT_FOUND"));
  });

  it("supports a custom redactor", async () => {
    const { manager } = setup({ redactor: createRedactor({ sensitiveKeys: ["success"] }) });
    const received: NexusMessage[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => received.push(msg) });
    manager.registerParticipant("ai");
    await manager.send("ai", { recipientId: "storage", payload: { success: "yes" } });
    assert.deepEqual(received[0]?.payload, { success: REDACTED });
  });
});
