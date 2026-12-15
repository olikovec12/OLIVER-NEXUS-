import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createRedactor, redact, REDACTED, redactText } from "../core/engine/index.ts";

describe("redaction: sensitive keys", () => {
  it("redacts common secret keys regardless of casing and separators", () => {
    const result = redact({
      password: "hunter2",
      API_KEY: "abc",
      apiKey: "abc",
      "api-key": "abc",
      accessToken: "t",
      Authorization: "Bearer x",
      clientSecret: "s",
      privateKey: "k",
      sessionId: "id",
    }) as Record<string, unknown>;
    for (const value of Object.values(result)) assert.equal(value, REDACTED);
  });

  it("keeps non-sensitive values unchanged", () => {
    assert.deepEqual(redact({ user: "oliver", count: 3, enabled: true, nothing: null }), {
      user: "oliver",
      count: 3,
      enabled: true,
      nothing: null,
    });
  });

  it("redacts nested objects, arrays and maps", () => {
    const result = redact({
      db: { host: "localhost", password: "p" },
      list: [{ token: "t", name: "a" }],
      map: new Map([["secret", "s"], ["region", "eu"]]),
    });
    assert.deepEqual(result, {
      db: { host: "localhost", password: REDACTED },
      list: [{ token: REDACTED, name: "a" }],
      map: { secret: REDACTED, region: "eu" },
    });
  });

  it("does not mutate the input", () => {
    const input = { password: "p", nested: { token: "t" } };
    redact(input);
    assert.deepEqual(input, { password: "p", nested: { token: "t" } });
  });

  it("supports additional sensitive keys", () => {
    const redactor = createRedactor({ sensitiveKeys: ["pin"] });
    assert.deepEqual(redactor({ pin: "1234", name: "x" }), { pin: REDACTED, name: "x" });
  });
});

describe("redaction: secrets inside text", () => {
  it("redacts bearer tokens", () => {
    const text = redactText("header Authorization: Bearer abc.def-123");
    assert.ok(!text.includes("abc.def-123"), text);
  });

  it("redacts key=value pairs", () => {
    const text = redactText("connect password=hunter2 user=oliver");
    assert.ok(!text.includes("hunter2"), text);
    assert.ok(text.includes("user=oliver"), text);
  });

  it("redacts JSON-style key/value pairs", () => {
    const text = redactText('{"apiKey": "super-secret-value", "id": 1}');
    assert.ok(!text.includes("super-secret-value"), text);
  });

  it("redacts credentials in URLs", () => {
    const text = redactText("postgres://admin:s3cr3t@db.local:5432/app");
    assert.ok(!text.includes("s3cr3t"), text);
    assert.ok(text.includes("db.local"), text);
  });

  it("redacts well-known token formats", () => {
    const samples = [
      "sk-abcdefghijklmnopqrstuvwx",
      "ghp_abcdefghijklmnopqrstuvwxyz0123",
      "AKIAABCDEFGHIJKLMNOP",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dGVzdHNpZ25hdHVyZQ",
    ];
    for (const sample of samples) {
      const text = redactText(`value ${sample} end`);
      assert.ok(!text.includes(sample), `${sample} leaked: ${text}`);
    }
  });

  it("redacts private key blocks", () => {
    const text = redactText("-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----");
    assert.equal(text, REDACTED);
  });

  it("supports custom patterns and requires the global flag", () => {
    const redactor = createRedactor({ patterns: [/NX-\d{4}/g] });
    assert.equal(redactor("code NX-1234"), `code ${REDACTED}`);
    assert.throws(() => createRedactor({ patterns: [/NX-\d{4}/] }), TypeError);
  });
});

describe("redaction: special values", () => {
  it("handles circular references", () => {
    const value: Record<string, unknown> = { name: "loop" };
    value["self"] = value;
    assert.deepEqual(redact(value), { name: "loop", self: "[Circular]" });
  });

  it("truncates very deep structures", () => {
    const redactor = createRedactor({ maxDepth: 2 });
    assert.deepEqual(redactor({ a: { b: { c: 1 } } }), { a: { b: "[Truncated]" } });
  });

  it("serializes errors and redacts their messages and causes", () => {
    const error = new Error("failed with token=abc123", { cause: new Error("password=hunter2") });
    const result = redact(error) as Record<string, unknown>;
    assert.equal(result["name"], "Error");
    assert.ok(!String(result["message"]).includes("abc123"));
    assert.ok(!JSON.stringify(result["cause"]).includes("hunter2"));
  });

  it("converts dates and bigints to strings", () => {
    assert.deepEqual(redact({ at: new Date("2026-01-01T00:00:00.000Z"), big: 10n }), {
      at: "2026-01-01T00:00:00.000Z",
      big: "10",
    });
  });
});
