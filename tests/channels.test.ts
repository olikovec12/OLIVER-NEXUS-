import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { ChannelManager, createCommunicationManager } from "../core/communication/index.ts";
import type { NexusMessage } from "../core/communication/index.ts";
import { createMemorySink, isNexusError, Logger, REDACTED, type NexusErrorCode } from "../core/engine/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function message(overrides: Partial<NexusMessage> = {}): NexusMessage {
  return {
    messageId: "msg-1",
    senderId: "sender",
    recipientId: "updates",
    type: "event",
    payload: { text: "hello" },
    timestamp: "2026-12-16T10:00:00.000Z",
    metadata: {},
    ...overrides,
  };
}

describe("channel manager: channels", () => {
  it("creates, lists, reads and deletes channels", () => {
    const channels = new ChannelManager();
    const info = channels.createChannel("updates", { description: "Status updates", ownerId: "ai" });
    assert.equal(info.name, "updates");
    assert.equal(info.description, "Status updates");
    assert.equal(info.ownerId, "ai");
    assert.deepEqual(info.subscribers, []);
    assert.ok(channels.hasChannel("updates"));
    assert.equal(channels.getChannel("updates")?.name, "updates");
    assert.equal(channels.listChannels().length, 1);
    assert.equal(channels.hasChannel("missing"), false);
    assert.equal(channels.getChannel("missing"), undefined);

    channels.deleteChannel("updates");
    assert.equal(channels.hasChannel("updates"), false);
    assert.equal(channels.listChannels().length, 0);
    assert.throws(() => channels.deleteChannel("updates"), code("COMM_CHANNEL_NOT_FOUND"));
    assert.throws(() => channels.deleteChannel("Missing Name"), code("COMM_CHANNEL_INVALID"));
  });

  it("rejects invalid names, options, owners and duplicates", () => {
    const channels = new ChannelManager();
    for (const bad of ["", "Updates", "has space", "1abc", "_x", "a".repeat(129)]) {
      assert.throws(() => channels.createChannel(bad), code("COMM_CHANNEL_INVALID"), bad);
    }
    assert.throws(() => channels.createChannel("ok", "bad" as never), code("COMM_CHANNEL_INVALID"));
    assert.throws(() => channels.createChannel("ok", { ownerId: "Bad Id" }), code("COMM_PARTICIPANT_INVALID"));
    assert.throws(() => channels.createChannel("ok", { description: 3 } as never), code("COMM_CHANNEL_INVALID"));
    assert.throws(() => channels.createChannel("ok", { extra: true } as never), code("COMM_CHANNEL_INVALID"));
    channels.createChannel("ok");
    assert.throws(() => channels.createChannel("ok"), code("COMM_CHANNEL_DUPLICATE"));
    assert.throws(() => new ChannelManager({ onSubscriberError: "no" as never }), code("COMM_INVALID_OPTION"));
    assert.throws(() => new ChannelManager({ redactor: "no" as never }), code("COMM_INVALID_OPTION"));
  });

  it("clears all channels", () => {
    const channels = new ChannelManager();
    channels.createChannel("a");
    channels.createChannel("b");
    channels.clear();
    assert.deepEqual(channels.listChannels(), []);
  });
});

describe("channel manager: subscriptions", () => {
  it("subscribes, tracks subscribers and unsubscribes", () => {
    const channels = new ChannelManager();
    channels.createChannel("updates");
    const first = () => {};
    const second = () => {};
    const off = channels.subscribe("updates", "storage", first);
    channels.subscribe("updates", "storage", second);
    channels.subscribe("updates", "ai", first);
    assert.equal(channels.subscriberCount("updates"), 2);
    assert.deepEqual(channels.subscribers("updates"), ["storage", "ai"]);

    assert.equal(channels.unsubscribe("updates", "storage", first), true);
    assert.equal(channels.unsubscribe("updates", "storage", first), false);
    assert.equal(channels.unsubscribe("updates", "ai"), true);
    assert.equal(channels.unsubscribe("updates", "ai"), false);
    off();
    assert.equal(channels.unsubscribe("updates", "storage"), true);
    assert.equal(channels.subscriberCount("updates"), 0);
    assert.deepEqual(channels.subscribers("updates"), []);
  });

  it("validates subscriber, handler and channel on subscribe and unsubscribe", () => {
    const channels = new ChannelManager();
    channels.createChannel("updates");
    assert.throws(() => channels.subscribe("missing", "storage", () => {}), code("COMM_CHANNEL_NOT_FOUND"));
    assert.throws(() => channels.subscribe("updates", "Bad Id", () => {}), code("COMM_PARTICIPANT_INVALID"));
    assert.throws(() => channels.subscribe("updates", "storage", "no" as never), code("COMM_CHANNEL_INVALID"));
    assert.throws(() => channels.unsubscribe("missing", "storage"), code("COMM_CHANNEL_NOT_FOUND"));
    assert.throws(() => channels.unsubscribe("updates", "storage", "no" as never), code("COMM_CHANNEL_INVALID"));
    assert.throws(() => channels.subscriberCount("missing"), code("COMM_CHANNEL_NOT_FOUND"));
  });

  it("the unsubscribe function is safe after the channel is deleted", () => {
    const channels = new ChannelManager();
    channels.createChannel("updates");
    const off = channels.subscribe("updates", "storage", () => {});
    channels.deleteChannel("updates");
    assert.doesNotThrow(() => off());
    assert.doesNotThrow(() => off());
  });

  it("removeSubscriber removes a subscriber from every channel", () => {
    const channels = new ChannelManager();
    channels.createChannel("a");
    channels.createChannel("b");
    channels.subscribe("a", "storage", () => {});
    channels.subscribe("b", "storage", () => {});
    channels.subscribe("a", "ai", () => {});
    assert.equal(channels.removeSubscriber("storage"), 2);
    assert.deepEqual(channels.subscribers("a"), ["ai"]);
    assert.deepEqual(channels.subscribers("b"), []);
    assert.equal(channels.removeSubscriber("ghost"), 0);
  });
});

describe("channel manager: broadcasting", () => {
  it("delivers a message to every subscriber handler", async () => {
    const channels = new ChannelManager();
    channels.createChannel("updates");
    const received: string[] = [];
    channels.subscribe("updates", "storage", (msg) => {
      received.push(`storage:${String(msg.payload)}`);
    });
    channels.subscribe("updates", "ai", (msg) => {
      received.push(`ai:${String(msg.payload)}`);
    });
    channels.subscribe("updates", "ai", (msg) => {
      received.push(`ai-2:${String(msg.payload)}`);
    });
    const result = await channels.broadcast("updates", message({ payload: "ping" }));
    assert.equal(result.delivered, 3);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(new Set(received), new Set(["storage:ping", "ai:ping", "ai-2:ping"]));
    assert.equal(received.length, 3);
  });

  it("awaits async handlers in subscription order", async () => {
    const channels = new ChannelManager();
    channels.createChannel("updates");
    const order: number[] = [];
    channels.subscribe("updates", "storage", async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(1);
    });
    channels.subscribe("updates", "storage", () => {
      order.push(2);
    });
    await channels.broadcast("updates", message());
    assert.deepEqual(order, [1, 2]);
  });

  it("isolates failing handlers and reports them redacted", async () => {
    const errors: Array<[unknown, string, string]> = [];
    const channels = new ChannelManager({ onSubscriberError: (error, channel, subscriberId) => errors.push([error, channel, subscriberId]) });
    channels.createChannel("updates");
    const received: string[] = [];
    channels.subscribe("updates", "storage", () => {
      received.push("before");
    });
    channels.subscribe("updates", "ai", () => {
      throw new Error("disk full with token=abc123");
    });
    channels.subscribe("updates", "storage", () => {
      received.push("after");
    });
    const result = await channels.broadcast("updates", message());
    assert.deepEqual(received, ["before", "after"]);
    assert.equal(result.delivered, 2);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0]?.code, "COMM_DELIVERY_FAILED");
    assert.equal(result.errors[0]?.details["channel"], "updates");
    assert.equal(result.errors[0]?.details["subscriberId"], "ai");
    assert.ok(!(result.errors[0]?.message ?? "").includes("abc123"));
    assert.ok((result.errors[0]?.message ?? "").includes(REDACTED));
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.[1], "updates");
    assert.equal(errors[0]?.[2], "ai");
  });

  it("a throwing error hook does not interrupt broadcasting", async () => {
    const channels = new ChannelManager({
      onSubscriberError: () => {
        throw new Error("hook broke");
      },
    });
    channels.createChannel("updates");
    let after = false;
    channels.subscribe("updates", "storage", () => {
      throw new Error("handler broke");
    });
    channels.subscribe("updates", "ai", () => {
      after = true;
    });
    const result = await channels.broadcast("updates", message());
    assert.equal(after, true);
    assert.equal(result.delivered, 1);
    assert.equal(result.errors.length, 1);
  });

  it("rejects unknown channels and invalid message structures", async () => {
    const channels = new ChannelManager();
    channels.createChannel("updates");
    await assert.rejects(channels.broadcast("missing", message()), code("COMM_CHANNEL_NOT_FOUND"));
    await assert.rejects(channels.broadcast("updates", { messageId: "x" } as never), code("COMM_MESSAGE_INVALID"));
  });
});

describe("channel manager: communication manager integration", () => {
  function setup() {
    const memory = createMemorySink();
    const logger = new Logger({ level: "debug", sinks: [memory.sink] });
    const manager = createCommunicationManager({ logger });
    return { manager, memory };
  }

  it("creates channels with an owner and only lets the owner delete them", () => {
    const { manager } = setup();
    manager.registerParticipant("ai");
    manager.registerParticipant("storage");
    manager.createChannel("updates", "ai");
    assert.throws(() => manager.deleteChannel("updates", "storage"), code("COMM_UNAUTHORIZED"));
    assert.ok(manager.hasChannel("updates"));
    assert.throws(() => manager.createChannel("other", "ghost"), code("COMM_PARTICIPANT_NOT_FOUND"));
    assert.throws(() => manager.deleteChannel("missing", "ai"), code("COMM_CHANNEL_NOT_FOUND"));
    manager.deleteChannel("updates", "ai");
    assert.equal(manager.hasChannel("updates"), false);
    const system = manager.createChannel("system-owned");
    manager.deleteChannel("system-owned");
    assert.equal(system.name, "system-owned");
  });

  it("broadcasts to subscribed participants only and redacts sensitive data", async () => {
    const { manager, memory } = setup();
    manager.registerParticipant("ai");
    const received: string[] = [];
    manager.registerParticipant({
      id: "storage",
      handler: (msg) => {
        received.push(`storage:${msg.type}:${String(msg.recipientId)}`);
      },
    });
    manager.registerParticipant({
      id: "workflow",
      handler: (msg) => {
        received.push(`workflow:${String(msg.payload)}`);
      },
    });
    manager.registerParticipant({ id: "settings", handler: () => received.push("settings") });
    manager.createChannel("updates");
    manager.subscribe("storage", "updates", (msg) => {
      received.push(`storage-channel:${String(msg.metadata["channel"])}:${String(msg.metadata["broadcast"])}`);
      assert.equal(msg.senderId, "ai");
      assert.equal(msg.recipientId, "updates");
      assert.equal(msg.type, "event");
      assert.equal(msg.metadata["apiKey"], REDACTED);
    });
    manager.subscribe("workflow", "updates", () => {});

    const result = await manager.broadcast("ai", "updates", {
      payload: { password: "hunter2", note: "Authorization: Bearer abc.def-123" },
      metadata: { apiKey: "secret-key" },
      correlationId: "broadcast-1",
    });
    assert.equal(result.delivered, 2);
    assert.equal(result.errors.length, 0);
    assert.equal(result.message.correlationId, "broadcast-1");
    assert.equal(result.message.metadata["channel"], "updates");
    assert.equal(result.message.metadata["broadcast"], true);
    assert.deepEqual(result.message.payload, {
      password: REDACTED,
      note: `Authorization: ${REDACTED}`,
    });
    assert.deepEqual(received, ["storage-channel:updates:true"]);
    assert.ok(!JSON.stringify(memory.entries).includes("hunter2"));
    assert.ok(!JSON.stringify(memory.entries).includes("secret-key"));
    assert.ok(!JSON.stringify(memory.entries).includes("abc.def-123"));
    assert.ok(!JSON.stringify(result).includes("hunter2"));
  });

  it("unsubscribe and unregister stop channel delivery", async () => {
    const { manager } = setup();
    manager.registerParticipant("ai");
    manager.registerParticipant("storage");
    manager.registerParticipant("workflow");
    manager.createChannel("updates");
    let storageCount = 0;
    let workflowCount = 0;
    const handler = () => {
      storageCount += 1;
    };
    manager.subscribe("storage", "updates", handler);
    manager.subscribe("workflow", "updates", () => {
      workflowCount += 1;
    });
    await manager.broadcast("ai", "updates", { payload: 1 });
    assert.equal(storageCount, 1);
    assert.equal(workflowCount, 1);

    assert.equal(manager.unsubscribe("storage", "updates", handler), true);
    await manager.broadcast("ai", "updates", { payload: 2 });
    assert.equal(storageCount, 1);
    assert.equal(workflowCount, 2);

    manager.unregisterParticipant("workflow");
    const result = await manager.broadcast("ai", "updates", { payload: 3 });
    assert.equal(result.delivered, 0);
    assert.equal(workflowCount, 2);
  });

  it("enforces channel permissions", async () => {
    const { manager } = setup();
    manager.registerParticipant({
      id: "restricted",
      permissions: { allowBroadcast: false },
    });
    manager.registerParticipant({
      id: "channel-only",
      permissions: { allowedChannels: ["updates"] },
    });
    manager.registerParticipant("listener");
    manager.createChannel("updates");
    manager.createChannel("other");
    manager.subscribe("listener", "updates", () => {});

    await assert.rejects(manager.broadcast("restricted", "updates", { payload: 1 }), code("COMM_UNAUTHORIZED"));
    assert.throws(() => manager.subscribe("channel-only", "other", () => {}), code("COMM_UNAUTHORIZED"));
    assert.doesNotThrow(() => manager.subscribe("channel-only", "updates", () => {}));
    await assert.doesNotReject(manager.broadcast("channel-only", "updates", { payload: 1 }));
    await assert.rejects(manager.broadcast("channel-only", "other", { payload: 1 }), code("COMM_UNAUTHORIZED"));
  });

  it("validates channel, participant and input on subscribe and broadcast", async () => {
    const { manager } = setup();
    manager.registerParticipant("ai");
    manager.createChannel("updates");
    assert.throws(() => manager.subscribe("ghost", "updates", () => {}), code("COMM_PARTICIPANT_NOT_FOUND"));
    assert.throws(() => manager.subscribe("ai", "missing", () => {}), code("COMM_CHANNEL_NOT_FOUND"));
    assert.throws(() => manager.subscribe("ai", "Bad Channel", () => {}), code("COMM_CHANNEL_INVALID"));
    await assert.rejects(manager.broadcast("ai", "missing", { payload: 1 }), code("COMM_CHANNEL_NOT_FOUND"));
    await assert.rejects(manager.broadcast("ghost", "updates", { payload: 1 }), code("COMM_SENDER_UNKNOWN"));
    await assert.rejects(
      manager.broadcast("ai", "updates", { payload: 1, senderId: "storage" } as never),
      code("COMM_SPOOFING"),
    );
    await assert.rejects(
      manager.broadcast("ai", "updates", { payload: 1, recipientId: "storage" } as never),
      code("COMM_MESSAGE_INVALID"),
    );
    await assert.rejects(manager.broadcast("ai", "updates", { payload: 1, type: "request" } as never), code("COMM_MESSAGE_INVALID"));
    await assert.rejects(manager.broadcast("ai", "updates", {} as never), code("COMM_MESSAGE_INVALID"));
  });
});
