import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { EventBus, isNexusError, type NexusError } from "../core/engine/index.ts";

interface TestEvents {
  [event: string]: unknown;
  "file:saved": { path: string };
  ping: number;
}

describe("event bus: delivery", () => {
  it("delivers payloads to subscribers", async () => {
    const bus = new EventBus<TestEvents>();
    const received: string[] = [];
    bus.on("file:saved", (payload, event) => {
      received.push(`${event}:${payload.path}`);
    });
    const result = await bus.emit("file:saved", { path: "/a.txt" });
    assert.deepEqual(received, ["file:saved:/a.txt"]);
    assert.deepEqual(result, { delivered: 1, errors: [] });
  });

  it("runs listeners in subscription order and awaits async listeners", async () => {
    const bus = new EventBus<TestEvents>();
    const order: number[] = [];
    bus.on("ping", async () => {
      await new Promise((r) => setTimeout(r, 5));
      order.push(1);
    });
    bus.on("ping", () => {
      order.push(2);
    });
    await bus.emit("ping", 0);
    assert.deepEqual(order, [1, 2]);
  });

  it("emitting without listeners is a no-op", async () => {
    const bus = new EventBus<TestEvents>();
    assert.deepEqual(await bus.emit("ping", 1), { delivered: 0, errors: [] });
  });

  it("isolates events from each other", async () => {
    const bus = new EventBus<TestEvents>();
    let calls = 0;
    bus.on("ping", () => {
      calls += 1;
    });
    await bus.emit("file:saved", { path: "x" });
    assert.equal(calls, 0);
  });
});

describe("event bus: subscriptions", () => {
  it("unsubscribe and off remove listeners", async () => {
    const bus = new EventBus<TestEvents>();
    let calls = 0;
    const listener = () => {
      calls += 1;
    };
    const unsubscribe = bus.on("ping", listener);
    unsubscribe();
    bus.on("ping", listener);
    bus.off("ping", listener);
    await bus.emit("ping", 1);
    assert.equal(calls, 0);
    assert.equal(bus.listenerCount("ping"), 0);
  });

  it("once listeners fire a single time", async () => {
    const bus = new EventBus<TestEvents>();
    let calls = 0;
    bus.once("ping", () => {
      calls += 1;
    });
    await bus.emit("ping", 1);
    await bus.emit("ping", 2);
    assert.equal(calls, 1);
  });

  it("waitFor resolves with the next payload", async () => {
    const bus = new EventBus<TestEvents>();
    const waiting = bus.waitFor("ping");
    await bus.emit("ping", 42);
    assert.equal(await waiting, 42);
  });

  it("listeners added during emit do not receive the current event", async () => {
    const bus = new EventBus<TestEvents>();
    let late = 0;
    bus.on("ping", () => {
      bus.on("ping", () => {
        late += 1;
      });
    });
    await bus.emit("ping", 1);
    assert.equal(late, 0);
  });

  it("counts and clears listeners", () => {
    const bus = new EventBus<TestEvents>();
    bus.on("ping", () => {});
    bus.on("ping", () => {});
    bus.on("file:saved", () => {});
    assert.equal(bus.listenerCount("ping"), 2);
    assert.equal(bus.listenerCount(), 3);
    bus.clear("ping");
    assert.equal(bus.listenerCount(), 1);
    bus.clear();
    assert.equal(bus.listenerCount(), 0);
  });

  it("rejects invalid event names and listeners", () => {
    const bus = new EventBus();
    assert.throws(() => bus.on("", () => {}), (e) => isNexusError(e, "EVENT_INVALID"));
    assert.throws(() => bus.on("has space", () => {}), (e) => isNexusError(e, "EVENT_INVALID"));
    assert.throws(() => bus.on("ok", "nope" as never), (e) => isNexusError(e, "EVENT_INVALID"));
  });
});

describe("event bus: listener errors", () => {
  it("a throwing listener does not stop other listeners", async () => {
    const bus = new EventBus<TestEvents>();
    const calls: string[] = [];
    bus.on("ping", () => {
      calls.push("first");
    });
    bus.on("ping", () => {
      throw new Error("sync failure");
    });
    bus.on("ping", async () => {
      throw new Error("async failure");
    });
    bus.on("ping", () => {
      calls.push("last");
    });
    const result = await bus.emit("ping", 1);
    assert.deepEqual(calls, ["first", "last"]);
    assert.equal(result.delivered, 2);
    assert.equal(result.errors.length, 2);
    for (const error of result.errors) assert.equal(error.code, "EVENT_LISTENER_FAILED");
    assert.match(result.errors[0]?.message ?? "", /sync failure/);
    assert.ok(result.errors[1]?.cause instanceof Error);
  });

  it("reports failures to onListenerError", async () => {
    const reported: Array<[NexusError, string]> = [];
    const bus = new EventBus<TestEvents>({ onListenerError: (error, event) => reported.push([error, event]) });
    bus.on("ping", () => {
      throw "plain string";
    });
    await bus.emit("ping", 1);
    assert.equal(reported.length, 1);
    assert.equal(reported[0]?.[1], "ping");
    assert.equal(reported[0]?.[0].details["event"], "ping");
  });

  it("a throwing error handler does not break emit", async () => {
    const bus = new EventBus<TestEvents>({ onListenerError: () => { throw new Error("handler broke"); } });
    let after = false;
    bus.on("ping", () => {
      throw new Error("x");
    });
    bus.on("ping", () => {
      after = true;
    });
    const result = await bus.emit("ping", 1);
    assert.equal(after, true);
    assert.equal(result.errors.length, 1);
  });
});
