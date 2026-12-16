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

describe("communication: request and response", () => {
  it("resolves a request with the matched response message", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "requester", handler: () => {} });
    manager.registerParticipant({
      id: "responder",
      handler: async (msg) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(msg.type, "request");
        assert.equal(msg.correlationId, "corr-req");
        assert.equal(msg.senderId, "requester");
        assert.equal(msg.recipientId, "responder");
        return { answer: 42, password: "hunter2" };
      },
    });
    const response = await manager.request<{ answer: number; password: string }>(
      "requester",
      { recipientId: "responder", payload: { question: "life" }, metadata: { source: "test" }, correlationId: "corr-req" },
    );
    assert.equal(response.type, "response");
    assert.equal(response.senderId, "responder");
    assert.equal(response.recipientId, "requester");
    assert.equal(response.correlationId, "corr-req");
    assert.deepEqual(response.payload, { answer: 42, password: REDACTED });
    assert.equal(typeof response.metadata["inReplyTo"], "string");
    assert.equal(manager.pendingRequestCount, 0);
  });

  it("uses unique correlation ids when the caller does not set one", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "responder", handler: (msg) => msg.payload });
    const first = await manager.request("requester", { recipientId: "responder", payload: "a" });
    const second = await manager.request("requester", { recipientId: "responder", payload: "b" });
    assert.equal(first.type, "response");
    assert.equal(second.type, "response");
    assert.equal(first.payload, "a");
    assert.equal(second.payload, "b");
    assert.ok(typeof first.correlationId === "string" && first.correlationId.length > 0);
    assert.ok(typeof second.correlationId === "string" && second.correlationId.length > 0);
    assert.notEqual(first.correlationId, second.correlationId);
  });

  it("treats a handler returning nothing as a null response payload", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "responder", handler: () => undefined });
    const response = await manager.request("requester", { recipientId: "responder", payload: 1 });
    assert.equal(response.payload, null);
  });

  it("returns an error response when the handler throws", async () => {
    const { manager, memory } = setup();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({
      id: "responder",
      handler: () => {
        throw new Error("disk full with password=hunter2");
      },
    });
    await assert.rejects(
      manager.request("requester", { recipientId: "responder", payload: 1 }),
      (error: unknown) => {
        assert.ok(isNexusError(error, "COMM_REQUEST_REJECTED"));
        assert.equal(error.details["responderCode"], "COMM_REQUEST_REJECTED");
        assert.equal(error.details["responderId"], "responder");
        assert.ok(error.message.includes("disk full"));
        assert.ok(!error.message.includes("hunter2"));
        assert.ok(isNexusError(error.cause, "COMM_REQUEST_REJECTED"));
        return true;
      },
    );
    assert.equal(manager.pendingRequestCount, 0);
    assert.ok(!JSON.stringify(memory.entries).includes("hunter2"));
    assert.ok(!JSON.stringify(memory.entries).includes("disk full with password=hunter2"));
  });

  it("preserves a NexusError code in the error response", async () => {
    const { manager } = setup();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({
      id: "responder",
      handler: () => {
        throw new NexusError("CONFIG_INVALID", "bad config");
      },
    });
    await assert.rejects(manager.request("requester", { recipientId: "responder", payload: 1 }), (error: unknown) => {
      assert.ok(isNexusError(error, "COMM_REQUEST_REJECTED"));
      assert.equal(error.details["responderCode"], "CONFIG_INVALID");
      assert.ok(isNexusError(error.cause, "CONFIG_INVALID"));
      return true;
    });
  });

  it("rejects invalid request input and missing handlers", async () => {
    const { manager } = setup();
    manager.registerParticipant("requester");
    manager.registerParticipant({ id: "responder", handler: (msg) => msg.payload });
    manager.registerParticipant("silent");
    await assert.rejects(manager.request("ghost", { recipientId: "responder", payload: 1 }), code("COMM_SENDER_UNKNOWN"));
    await assert.rejects(manager.request("requester", { recipientId: "ghost", payload: 1 }), code("COMM_RECIPIENT_UNKNOWN"));
    await assert.rejects(manager.request("requester", { recipientId: "silent", payload: 1 }), code("COMM_NO_HANDLER"));
    await assert.rejects(manager.request("requester", { recipientId: "responder" } as never), code("COMM_MESSAGE_INVALID"));
    await assert.rejects(manager.request("requester", { recipientId: "Bad", payload: 1 }), code("COMM_MESSAGE_INVALID"));
    await assert.rejects(
      manager.request("requester", { recipientId: "responder", payload: 1, senderId: "ghost" } as never),
      code("COMM_SPOOFING"),
    );
    await assert.rejects(
      manager.request("requester", { recipientId: "responder", payload: 1, correlationId: "bad id" }),
      code("COMM_MESSAGE_INVALID"),
    );
    await assert.rejects(
      manager.request("requester", { recipientId: "responder", payload: 1 }, { timeoutMs: 0 }),
      code("COMM_INVALID_OPTION"),
    );
    await assert.rejects(
      manager.request("requester", { recipientId: "responder", payload: 1 }, { timeoutMs: Number.NaN }),
      code("COMM_INVALID_OPTION"),
    );
    await assert.rejects(manager.request("requester", { recipientId: "responder", payload: 1 }, "no" as never), code("COMM_INVALID_OPTION"));
    assert.equal(manager.pendingRequestCount, 0);
  });

  it("rejects a duplicate pending correlation id", async () => {
    const { manager } = setup();
    const gate = deferred<string>();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "responder", handler: () => gate.promise });
    const first = manager.request("requester", { recipientId: "responder", payload: 1, correlationId: "same" });
    await assert.rejects(
      manager.request("requester", { recipientId: "responder", payload: 2, correlationId: "same" }),
      code("COMM_CORRELATION_CONFLICT"),
    );
    gate.resolve("done");
    assert.equal((await first).payload, "done");
    assert.equal(manager.pendingRequestCount, 0);
  });

  it("blocks response spoofing and accepts only the expected responder", async () => {
    const { manager } = setup();
    const gate = deferred<string>();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "attacker" });
    manager.registerParticipant({ id: "responder", handler: () => gate.promise });
    const pending = manager.request("requester", { recipientId: "responder", payload: "q", correlationId: "corr-spoof" });

    await assert.rejects(
      manager.send("attacker", { recipientId: "requester", type: "response", payload: "evil", correlationId: "corr-spoof" }),
      code("COMM_SPOOFING"),
    );
    await assert.rejects(
      manager.send("responder", { recipientId: "attacker", type: "response", payload: "misrouted", correlationId: "corr-spoof" }),
      code("COMM_SPOOFING"),
    );
    assert.equal(manager.pendingRequestCount, 1);

    const accepted = await manager.send("responder", {
      recipientId: "requester",
      type: "response",
      payload: "from-responder",
      correlationId: "corr-spoof",
    });
    assert.equal(accepted.delivered, 1);
    const response = await pending;
    assert.equal(response.payload, "from-responder");
    assert.equal(response.senderId, "responder");
    assert.equal(response.correlationId, "corr-spoof");
    assert.equal(manager.pendingRequestCount, 0);

    gate.resolve("late-handler-value");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(manager.pendingRequestCount, 0);
  });

  it("accepts a valid error response sent by the expected responder", async () => {
    const { manager } = setup();
    const gate = deferred<string>();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "responder", handler: () => gate.promise });
    const pending = manager.request("requester", { recipientId: "responder", payload: 1, correlationId: "corr-err" });
    const sent = await manager.send("responder", {
      recipientId: "requester",
      type: "error",
      payload: { code: "CONFIG_INVALID", message: "not allowed" },
      correlationId: "corr-err",
    });
    assert.equal(sent.message.type, "error");
    await assert.rejects(pending, (error: unknown) => {
      assert.ok(isNexusError(error, "COMM_REQUEST_REJECTED"));
      assert.equal(error.details["responderCode"], "CONFIG_INVALID");
      return true;
    });
    gate.resolve("late");
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it("sends a forged sender id as a spoofing error", async () => {
    const { manager } = setup();
    const received: unknown[] = [];
    manager.registerParticipant({ id: "storage", handler: (msg) => received.push(msg) });
    manager.registerParticipant("ai");
    const input = { recipientId: "storage", payload: "spoof", senderId: "storage" } as unknown as SendMessageInput;
    await assert.rejects(manager.send("ai", input), code("COMM_SPOOFING"));
    assert.deepEqual(received, []);
  });

  it("cancels pending requests and ignores late responses", async () => {
    const { manager, memory } = setup();
    const gate = deferred<string>();
    manager.registerParticipant({ id: "requester" });
    manager.registerParticipant({ id: "responder", handler: () => gate.promise });
    const pending = manager.request("requester", { recipientId: "responder", payload: 1, correlationId: "cancel-me" });
    assert.equal(manager.pendingRequestCount, 1);
    assert.equal(manager.cancelRequest("cancel-me"), true);
    assert.equal(manager.cancelRequest("cancel-me"), false);
    assert.throws(() => manager.cancelRequest(""), code("COMM_MESSAGE_INVALID"));
    await assert.rejects(pending, code("COMM_REQUEST_CANCELLED"));
    assert.equal(manager.pendingRequestCount, 0);
    gate.resolve("too late");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(manager.pendingRequestCount, 0);
    assert.ok(memory.entries.some((entry) => entry.message.includes("Dropping late")));
  });

  it("rejects pending requests when a participant unregisters", async () => {
    const { manager } = setup();
    const firstGate = deferred<string>();
    const secondGate = deferred<string>();
    manager.registerParticipant("requester");
    manager.registerParticipant({ id: "responder", handler: () => firstGate.promise });
    manager.registerParticipant({ id: "other", handler: () => secondGate.promise });
    manager.registerParticipant({ id: "silent", handler: () => new Promise(() => {}) });

    const asRequester = manager.request("requester", { recipientId: "responder", payload: 1, correlationId: "r1" });
    const asResponder = manager.request("silent", { recipientId: "other", payload: 2, correlationId: "r2" });
    const third = manager.request("requester", { recipientId: "silent", payload: 3, correlationId: "r3" });
    const expectRequester = assert.rejects(asRequester, (error: unknown) => isNexusError(error, "COMM_PARTICIPANT_NOT_FOUND") && error.details["correlationId"] === "r1");
    const expectResponder = assert.rejects(asResponder, (error: unknown) => isNexusError(error, "COMM_PARTICIPANT_NOT_FOUND") && error.details["correlationId"] === "r2");
    const expectThird = assert.rejects(third, (error: unknown) => isNexusError(error, "COMM_PARTICIPANT_NOT_FOUND") && error.details["correlationId"] === "r3");
    assert.equal(manager.pendingRequestCount, 3);
    manager.unregisterParticipant("responder");
    await expectRequester;
    manager.unregisterParticipant("silent");
    await expectThird;
    await expectResponder;
    assert.equal(manager.pendingRequestCount, 0);
    manager.unregisterParticipant("other");
    firstGate.resolve("late");
    secondGate.resolve("late");
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
});

