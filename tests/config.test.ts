import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { ConfigManager, defineConfigSchema, isNexusError, NexusError, REDACTED } from "../core/engine/index.ts";

const schema = defineConfigSchema({
  appName: { type: "string", default: "OLIVER NEXUS" },
  port: { type: "number", default: 4000, validate: (v) => (v > 0 && v < 65536) || "must be a valid port" },
  debug: { type: "boolean", default: false },
  dataDir: { type: "string", required: true },
  apiToken: { type: "string", sensitive: true, validate: (v) => v.length >= 8 || "too short" },
  region: { type: "string", env: "CUSTOM_REGION" },
});

const create = () => new ConfigManager(schema);

function catchError(fn: () => void): NexusError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof NexusError);
    return error;
  }
  assert.fail("expected an error");
}

describe("config manager", () => {
  it("returns defaults", () => {
    const config = create();
    assert.equal(config.get("appName"), "OLIVER NEXUS");
    assert.equal(config.get("port"), 4000);
    assert.equal(config.get("debug"), false);
    assert.equal(config.get("dataDir"), undefined);
    assert.equal(config.has("dataDir"), false);
  });

  it("loads and sets typed values", () => {
    const config = create();
    config.load({ port: 8080, dataDir: "/data" });
    config.set("debug", true);
    assert.equal(config.get("port"), 8080);
    assert.equal(config.require("dataDir"), "/data");
    assert.equal(config.get("debug"), true);
  });

  it("rejects unknown keys", () => {
    const error = catchError(() => create().load({ colour: "red" }));
    assert.equal(error.code, "CONFIG_UNKNOWN_KEY");
    assert.throws(() => create().get("colour" as never), (e) => isNexusError(e, "CONFIG_UNKNOWN_KEY"));
  });

  it("rejects wrong types and non-finite numbers", () => {
    assert.throws(() => create().load({ port: "80" }), (e) => isNexusError(e, "CONFIG_INVALID"));
    assert.throws(() => create().load({ port: Number.NaN }), (e) => isNexusError(e, "CONFIG_INVALID"));
    assert.throws(() => create().load({ debug: "yes" }), (e) => isNexusError(e, "CONFIG_INVALID"));
  });

  it("runs custom validators", () => {
    const error = catchError(() => create().load({ port: 70000 }));
    assert.equal(error.code, "CONFIG_INVALID");
    assert.match(error.message, /must be a valid port/);
  });

  it("applies loads atomically", () => {
    const config = create();
    assert.throws(() => config.load({ dataDir: "/data", port: -1 }));
    assert.equal(config.get("dataDir"), undefined);
  });

  it("validate() reports missing required values", () => {
    const config = create();
    const error = catchError(() => config.validate());
    assert.equal(error.code, "CONFIG_INVALID");
    assert.match(error.message, /dataDir/);
    config.set("dataDir", "/data");
    assert.doesNotThrow(() => config.validate());
  });

  it("require() throws for missing values", () => {
    assert.throws(() => create().require("dataDir"), (e) => isNexusError(e, "CONFIG_INVALID"));
  });

  it("loads values from environment variables", () => {
    const config = create();
    config.loadFromEnv({
      NEXUS_PORT: "9000",
      NEXUS_DEBUG: "true",
      NEXUS_DATA_DIR: "C:\\Users\\oliver\\nexus",
      NEXUS_APP_NAME: "Nexus Dev",
      CUSTOM_REGION: "eu",
      UNRELATED: "ignored",
    });
    assert.equal(config.get("port"), 9000);
    assert.equal(config.get("debug"), true);
    assert.equal(config.get("dataDir"), "C:\\Users\\oliver\\nexus");
    assert.equal(config.get("appName"), "Nexus Dev");
    assert.equal(config.get("region"), "eu");
  });

  it("supports a custom env prefix and boolean spellings", () => {
    const config = create();
    config.loadFromEnv({ APP_DEBUG: "on" }, "APP_");
    assert.equal(config.get("debug"), true);
    config.loadFromEnv({ APP_DEBUG: "0" }, "APP_");
    assert.equal(config.get("debug"), false);
  });

  it("rejects unparsable environment values", () => {
    assert.throws(() => create().loadFromEnv({ NEXUS_PORT: "eighty" }), (e) => isNexusError(e, "CONFIG_INVALID"));
    assert.throws(() => create().loadFromEnv({ NEXUS_DEBUG: "maybe" }), (e) => isNexusError(e, "CONFIG_INVALID"));
  });

  it("freeze() prevents further changes", () => {
    const config = create();
    config.freeze();
    assert.equal(config.frozen, true);
    assert.throws(() => config.set("port", 1), (e) => isNexusError(e, "CONFIG_FROZEN"));
    assert.throws(() => config.loadFromEnv({ NEXUS_PORT: "1" }), (e) => isNexusError(e, "CONFIG_FROZEN"));
  });

  it("snapshot() redacts sensitive values", () => {
    const config = create();
    config.load({ apiToken: "super-secret-token", dataDir: "/d" });
    const snapshot = config.snapshot();
    assert.equal(snapshot["apiToken"], REDACTED);
    assert.equal(snapshot["dataDir"], "/d");
    assert.ok(!JSON.stringify(config).includes("super-secret-token"));
    assert.equal(config.get("apiToken"), "super-secret-token");
  });

  it("never includes sensitive values in validation errors", () => {
    const error = catchError(() => create().load({ apiToken: "short" }));
    assert.ok(!error.message.includes("short\""));
    assert.ok(!JSON.stringify(error.details).includes("short"));
    assert.match(error.message, /apiToken/);
  });

  it("rejects invalid schema defaults", () => {
    assert.throws(
      () => new ConfigManager({ port: { type: "number", default: 0, validate: (v) => v > 0 || "positive" } }),
      (e) => isNexusError(e, "CONFIG_INVALID"),
    );
    assert.throws(
      () => new ConfigManager({ x: { type: "date" as never } }),
      (e) => isNexusError(e, "CONFIG_INVALID"),
    );
  });

  it("treats a throwing validator as invalid", () => {
    const config = new ConfigManager({ name: { type: "string", validate: () => { throw new Error("boom"); } } });
    assert.throws(() => config.set("name", "x"), (e) => isNexusError(e, "CONFIG_INVALID"));
  });
});
