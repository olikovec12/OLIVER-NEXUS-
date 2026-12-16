import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createConsoleSink, createMemorySink, Logger, REDACTED } from "../core/engine/index.ts";

const fixedClock = () => new Date("2026-12-15T10:00:00.000Z");

function setup(level: "debug" | "info" | "warn" | "error" | "silent" = "debug") {
  const memory = createMemorySink();
  const logger = new Logger({ level, sinks: [memory.sink], clock: fixedClock });
  return { memory, logger };
}

describe("logger", () => {
  it("writes structured entries", () => {
    const { memory, logger } = setup();
    logger.info("hello", { count: 1 });
    assert.deepEqual(memory.entries[0], {
      timestamp: "2026-12-15T10:00:00.000Z",
      level: "info",
      message: "hello",
      context: { count: 1 },
    });
  });

  it("filters entries below the configured level", () => {
    const { memory, logger } = setup("warn");
    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");
    assert.deepEqual(memory.entries.map((e) => e.level), ["warn", "error"]);
  });

  it("silent level suppresses everything", () => {
    const { memory, logger } = setup("silent");
    logger.error("e");
    assert.equal(memory.entries.length, 0);
  });

  it("can change level at runtime and rejects unknown levels", () => {
    const { memory, logger } = setup("error");
    logger.info("hidden");
    logger.setLevel("info");
    logger.info("shown");
    assert.deepEqual(memory.entries.map((e) => e.message), ["shown"]);
    assert.throws(() => logger.setLevel("verbose" as never), TypeError);
    assert.throws(() => new Logger({ level: "loud" as never }), TypeError);
  });

  it("child loggers add nested scopes and share level and sinks", () => {
    const { memory, logger } = setup("info");
    const child = logger.child("storage").child("db");
    child.info("ready");
    logger.setLevel("error");
    child.info("ignored");
    assert.equal(memory.entries.length, 1);
    assert.equal(memory.entries[0]?.scope, "storage:db");
  });

  it("redacts sensitive data in context and messages", () => {
    const { memory, logger } = setup();
    logger.info("login with password=hunter2", { user: "oliver", token: "abc", nested: { apiKey: "k" } });
    const entry = memory.entries[0];
    assert.ok(entry);
    assert.ok(!entry.message.includes("hunter2"));
    assert.deepEqual(entry.context, { user: "oliver", token: REDACTED, nested: { apiKey: REDACTED } });
    assert.ok(!JSON.stringify(memory.entries).includes("hunter2"));
  });

  it("serializes errors in context safely", () => {
    const { memory, logger } = setup();
    logger.error("failed", { error: new Error("secret=xyz") });
    const serialized = JSON.stringify(memory.entries[0]);
    assert.ok(serialized.includes('"name":"Error"'));
    assert.ok(!serialized.includes("xyz"));
  });

  it("a failing sink does not break logging or other sinks", () => {
    const memory = createMemorySink();
    const logger = new Logger({
      sinks: [() => { throw new Error("disk full"); }, memory.sink],
      clock: fixedClock,
    });
    assert.doesNotThrow(() => logger.info("still logged"));
    assert.equal(memory.entries.length, 1);
  });

  it("addSink returns a function that removes the sink", () => {
    const { logger } = setup();
    const extra = createMemorySink();
    const remove = logger.addSink(extra.sink);
    logger.info("one");
    remove();
    logger.info("two");
    assert.equal(extra.entries.length, 1);
  });

  it("memory sink keeps only the most recent entries", () => {
    const memory = createMemorySink(2);
    const logger = new Logger({ sinks: [memory.sink] });
    logger.info("1");
    logger.info("2");
    logger.info("3");
    assert.deepEqual(memory.entries.map((e) => e.message), ["2", "3"]);
    memory.clear();
    assert.equal(memory.entries.length, 0);
  });

  it("console sink writes JSON lines and routes warnings to stderr", () => {
    const out: string[] = [];
    const err: string[] = [];
    const sink = createConsoleSink({ stdout: { write: (c: string) => out.push(c) }, stderr: { write: (c: string) => err.push(c) } });
    const logger = new Logger({ sinks: [sink], clock: fixedClock });
    logger.info("i");
    logger.warn("w");
    assert.equal(out.length, 1);
    assert.equal(err.length, 1);
    assert.equal(JSON.parse(out[0] ?? "").message, "i");
    assert.equal(JSON.parse(err[0] ?? "").level, "warn");
  });
});
