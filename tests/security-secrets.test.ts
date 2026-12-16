import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createMemorySink, isNexusError, Logger, REDACTED, type NexusErrorCode } from "../core/engine/index.ts";
import {
  createSafeFileGuard,
  createSecretManager,
  createSecureConfigStore,
  createSecurityManager,
  SecretManager,
  SecureConfigStore,
  type SafeFileGuard,
} from "../core/security/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);
const symlinkSafe = process.platform !== "win32";

describe("security: secret manager", () => {
  let root: string;
  let memory: ReturnType<typeof createMemorySink>;
  let logger: Logger;
  let now: Date;
  const clock = () => new Date(now);
  const tick = () => {
    now = new Date(now.getTime() + 1000);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-secrets-"));
    now = new Date("2026-03-01T08:00:00.000Z");
    memory = createMemorySink();
    logger = new Logger({ level: "debug", scope: "secrets", sinks: [memory.sink] });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("stores secrets in memory, lists metadata only and validates input", () => {
    const secrets = new SecretManager({ clock, logger });
    assert.equal(secrets.size, 0);
    assert.equal(secrets.encryptedAtRest, false);
    assert.equal(secrets.filePath, undefined);
    const first = secrets.set("openai.apiKey", "sk-first-secret-value", { description: "OpenAI key" });
    assert.equal(first.name, "openai.apiKey");
    assert.equal(first.description, "OpenAI key");
    assert.equal(first.createdAt, "2026-03-01T08:00:00.000Z");
    assert.equal(secrets.get("openai.apiKey"), "sk-first-secret-value");
    assert.equal(secrets.getOptional("openai.apiKey"), "sk-first-secret-value");
    assert.equal(secrets.require("openai.apiKey"), "sk-first-secret-value");
    assert.equal(secrets.has("openai.apiKey"), true);
    assert.equal(secrets.has("missing"), false);
    assert.equal(secrets.getOptional("missing"), undefined);
    assert.throws(() => secrets.get("missing"), code("SEC_SECRET_NOT_FOUND"));
    assert.throws(() => secrets.rotate("missing", "x"), code("SEC_SECRET_NOT_FOUND"));
    tick();
    const updated = secrets.set("openai.apiKey", "sk-second-secret-value");
    assert.equal(updated.description, "OpenAI key");
    assert.equal(updated.createdAt, "2026-03-01T08:00:00.000Z");
    assert.equal(updated.updatedAt, "2026-03-01T08:00:01.000Z");
    assert.equal(secrets.get("openai.apiKey"), "sk-second-secret-value");
    secrets.set("github.token", "ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    secrets.set("extra", "value");
    assert.equal(secrets.size, 3);
    assert.deepEqual(secrets.list().map((entry) => entry.name), ["extra", "github.token", "openai.apiKey"]);
    assert.deepEqual(secrets.list("openai.").map((entry) => entry.name), ["openai.apiKey"]);
    assert.equal(JSON.stringify(secrets.list()).includes("sk-second-secret-value"), false);
    assert.equal(JSON.stringify(secrets.list()).includes("value"), false);
    tick();
    const rotated = secrets.rotate("extra", "new-value");
    assert.equal(rotated.updatedAt, "2026-03-01T08:00:02.000Z");
    assert.equal(secrets.get("extra"), "new-value");
    assert.equal(secrets.delete("extra"), true);
    assert.equal(secrets.delete("extra"), false);
    assert.equal(secrets.getOptional("extra"), undefined);
    assert.equal(secrets.clear(), 2);
    assert.equal(secrets.clear(), 0);
    assert.equal(secrets.size, 0);

    assert.throws(() => secrets.set("bad name", "x"), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.set("1abc", "x"), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.set("name", ""), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.set("name", 5 as never), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.set("name", "x", null as never), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.set("name", "x", { description: "" }), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.get("bad name"), code("SEC_INVALID_OPTION"));
    assert.throws(() => secrets.list(5 as never), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecretManager({ filePath: join(root, "s.json") }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecretManager({ filePath: "", masterKey: "k" }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecretManager({ masterKey: "" }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecretManager(null as never), code("SEC_INVALID_OPTION"));
    assert.equal(JSON.stringify(memory.entries).includes("sk-first-secret-value"), false);
    assert.equal(JSON.stringify(memory.entries).includes("sk-second-secret-value"), false);
    assert.equal(JSON.stringify(memory.entries).includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), false);
    assert.ok(memory.entries.some((entry) => entry.message === "Secret stored"));
  });

  it("encrypts secrets at rest and reloads them with the same master key", () => {
    const filePath = join(root, "nested", "secrets.json");
    const secrets = new SecretManager({ filePath, masterKey: "correct horse battery staple", clock, logger });
    assert.equal(secrets.encryptedAtRest, true);
    assert.equal(secrets.filePath, filePath);
    secrets.set("openai.apiKey", "sk-live-1234567890", { description: "OpenAI" });
    secrets.set("github.token", "ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    assert.equal(existsSync(filePath), true);
    const raw = readFileSync(filePath, "utf8");
    assert.equal(raw.includes("sk-live-1234567890"), false);
    assert.equal(raw.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), false);
    assert.equal(raw.includes("openai.apiKey"), false);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.equal(parsed["version"], 1);
    assert.equal(typeof parsed["salt"], "string");
    assert.equal(typeof parsed["iv"], "string");
    assert.equal(typeof parsed["tag"], "string");
    assert.equal(typeof parsed["data"], "string");

    const reloaded = new SecretManager({ filePath, masterKey: "correct horse battery staple", clock });
    assert.equal(reloaded.size, 2);
    assert.equal(reloaded.get("openai.apiKey"), "sk-live-1234567890");
    assert.equal(reloaded.get("github.token"), "ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    assert.equal(reloaded.list("openai.")[0]?.description, "OpenAI");
    assert.equal(reloaded.delete("github.token"), true);
    const afterDelete = new SecretManager({ filePath, masterKey: "correct horse battery staple" });
    assert.deepEqual(afterDelete.list().map((entry) => entry.name), ["openai.apiKey"]);

    assert.throws(
      () => new SecretManager({ filePath, masterKey: "wrong key" }),
      (error: unknown) => isNexusError(error, "SEC_SECRET_STORE_FAILED") && error.details["filePath"] === filePath,
    );
    writeFileSync(filePath, "not encrypted at all");
    assert.throws(() => new SecretManager({ filePath, masterKey: "correct horse battery staple" }), code("SEC_SECRET_STORE_FAILED"));
    writeFileSync(filePath, JSON.stringify({ version: 1, salt: "a", iv: "b", tag: "c", data: "d" }));
    assert.throws(() => new SecretManager({ filePath, masterKey: "correct horse battery staple" }), code("SEC_SECRET_STORE_FAILED"));
  });

  it("writes the secret file with owner-only permissions where supported", { skip: process.platform === "win32" }, () => {
    const filePath = join(root, "secrets.json");
    const secrets = new SecretManager({ filePath, masterKey: "master-key" });
    secrets.set("key", "value");
    const mode = statSync(filePath).mode & 0o777;
    assert.equal(mode, 0o600);
  });
});

describe("security: secure configuration", () => {
  let root: string;
  let memory: ReturnType<typeof createMemorySink>;
  let logger: Logger;
  let now: Date;
  const clock = () => new Date(now);
  const tick = () => {
    now = new Date(now.getTime() + 1000);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-secure-config-"));
    now = new Date("2026-03-01T08:00:00.000Z");
    memory = createMemorySink();
    logger = new Logger({ level: "debug", scope: "config", sinks: [memory.sink] });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("classifies sensitive keys, stores them as secrets and masks every view", () => {
    const secrets = new SecretManager({ clock, logger });
    const config = new SecureConfigStore({ secrets, clock, logger });
    assert.equal(config.isSensitiveKey("app.name"), false);
    assert.equal(config.isSensitiveKey("openai.apiKey"), true);
    assert.equal(config.isSensitiveKey("DB_PASSWORD"), true);
    assert.equal(config.isSensitiveKey("github.token"), true);

    const plain = config.set("app.name", "OLIVER NEXUS");
    assert.equal(plain.value, "OLIVER NEXUS");
    assert.equal(plain.sensitive, false);
    const sensitive = config.set("openai.apiKey", "sk-config-secret-123");
    assert.equal(sensitive.sensitive, true);
    assert.equal(sensitive.value, REDACTED);
    assert.equal(config.get("openai.apiKey"), "sk-config-secret-123");
    assert.equal(config.get("app.name"), "OLIVER NEXUS");
    assert.equal(config.get("missing"), undefined);
    assert.equal(config.has("openai.apiKey"), true);
    assert.equal(secrets.get("config.openai.apiKey"), JSON.stringify("sk-config-secret-123"));
    assert.equal(secrets.has("config.app.name"), false);

    config.set("app.settings", { theme: "dark", nested: { retries: 3 } });
    assert.deepEqual(config.get("app.settings"), { theme: "dark", nested: { retries: 3 } });
    config.set("feature.flag", true, { sensitive: true });
    assert.equal(config.getEntry("feature.flag")?.value, REDACTED);
    assert.equal(config.get("feature.flag"), true);
    config.set("custom.public", { visible: true }, { sensitive: false });
    assert.equal(config.getEntry("custom.public")?.sensitive, false);
    tick();
    config.set("app.name", "OLIVER");
    const entries = config.list();
    assert.deepEqual(entries.map((entry) => entry.key), ["app.name", "app.settings", "custom.public", "feature.flag", "openai.apiKey"]);
    assert.equal(entries.find((entry) => entry.key === "openai.apiKey")?.value, REDACTED);
    assert.equal(entries.find((entry) => entry.key === "app.name")?.updatedAt, "2026-03-01T08:00:01.000Z");
    assert.deepEqual(config.snapshot(), {
      "app.name": "OLIVER",
      "app.settings": { theme: "dark", nested: { retries: 3 } },
      "custom.public": { visible: true },
      "feature.flag": REDACTED,
      "openai.apiKey": REDACTED,
    });

    const copy = config.get("app.settings") as { nested: { retries: number } };
    copy.nested.retries = 99;
    assert.equal((config.get("app.settings") as { nested: { retries: number } }).nested.retries, 3);

    assert.equal(config.delete("openai.apiKey"), true);
    assert.equal(config.delete("openai.apiKey"), false);
    assert.equal(secrets.has("config.openai.apiKey"), false);
    assert.equal(config.has("openai.apiKey"), false);
    assert.equal(JSON.stringify(config.list()).includes("sk-config-secret-123"), false);
    assert.equal(JSON.stringify(config.snapshot()).includes("sk-config-secret-123"), false);
    assert.equal(JSON.stringify(memory.entries).includes("sk-config-secret-123"), false);

    assert.throws(() => config.set("", 1), code("SEC_INVALID_OPTION"));
    assert.throws(() => config.set("bad key", 1), code("SEC_INVALID_OPTION"));
    assert.throws(() => config.set("key", undefined), code("SEC_INVALID_OPTION"));
    assert.throws(() => config.set("key", () => 1), code("SEC_INVALID_OPTION"));
    assert.throws(() => config.set("key", 1n), code("SEC_INVALID_OPTION"));
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.throws(() => config.set("key", circular), code("SEC_INVALID_OPTION"));
    assert.throws(() => config.set("key", 1, { sensitive: "yes" as never }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecureConfigStore(null as never), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecureConfigStore({ secrets: {} as never }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSecureConfigStore({ sensitiveKeys: [5 as never] }), code("SEC_INVALID_OPTION"));
  });

  it("persists normal entries in plain text and sensitive entries encrypted", () => {
    const filePath = join(root, "config", "settings.json");
    const secrets = new SecretManager({ filePath: join(root, "config", "secrets.json"), masterKey: "master-key", clock });
    const config = new SecureConfigStore({ filePath, secrets, clock, sensitiveKeys: ["license"] });
    config.set("app.name", "OLIVER");
    config.set("app.port", 4000);
    config.set("openai.apiKey", "sk-persisted-secret-999");
    config.set("app.licenseCode", "LICENSE-ABC-123");
    assert.equal(config.isSensitiveKey("app.licenseCode"), true);

    const raw = readFileSync(filePath, "utf8");
    assert.equal(raw.includes("sk-persisted-secret-999"), false);
    assert.equal(raw.includes("LICENSE-ABC-123"), false);
    assert.equal(raw.includes("openai.apiKey"), false);
    assert.equal(raw.includes("OLIVER"), true);
    assert.equal(raw.includes("4000"), true);

    const reloadedSecrets = new SecretManager({ filePath: join(root, "config", "secrets.json"), masterKey: "master-key", clock });
    const reloaded = new SecureConfigStore({ filePath, secrets: reloadedSecrets, clock, sensitiveKeys: ["license"] });
    assert.equal(reloaded.get("app.name"), "OLIVER");
    assert.equal(reloaded.get("app.port"), 4000);
    assert.equal(reloaded.get("openai.apiKey"), "sk-persisted-secret-999");
    assert.equal(reloaded.get("app.licenseCode"), "LICENSE-ABC-123");
    assert.equal(reloaded.getEntry("openai.apiKey")?.sensitive, true);
    assert.equal(reloaded.snapshot()["openai.apiKey"], REDACTED);
    assert.deepEqual(reloaded.snapshot()["app.name"], "OLIVER");
    assert.equal(memory.entries.every((entry) => !JSON.stringify(entry).includes("sk-persisted-secret-999")), true);

    reloaded.delete("openai.apiKey");
    const again = new SecureConfigStore({ filePath, secrets: reloadedSecrets, clock });
    assert.equal(again.has("openai.apiKey"), false);
    assert.equal(again.get("app.port"), 4000);
  });

  it("keeps sensitive values in memory only when no secret manager is given", () => {
    const filePath = join(root, "settings.json");
    const config = new SecureConfigStore({ filePath, clock });
    config.set("app.name", "OLIVER");
    config.set("database.password", "db-secret-value");
    assert.equal(config.get("database.password"), "db-secret-value");
    const raw = readFileSync(filePath, "utf8");
    assert.equal(raw.includes("db-secret-value"), false);
    assert.equal(raw.includes("OLIVER"), true);
    const reloaded = new SecureConfigStore({ filePath, clock });
    assert.equal(reloaded.get("app.name"), "OLIVER");
    assert.equal(reloaded.has("database.password"), false);
    assert.equal(reloaded.get("database.password"), undefined);

    writeFileSync(filePath, "broken json");
    assert.throws(() => new SecureConfigStore({ filePath }), code("SEC_STORAGE_FAILED"));
    writeFileSync(filePath, JSON.stringify({ version: 2, entries: {} }));
    assert.throws(() => new SecureConfigStore({ filePath }), code("SEC_STORAGE_FAILED"));
  });
});

describe("security: safe file guard", () => {
  let root: string;
  let workspace: string;
  let outside: string;
  let memory: ReturnType<typeof createMemorySink>;
  let logger: Logger;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-guard-"));
    workspace = join(root, "workspace");
    outside = join(root, "outside");
    memory = createMemorySink();
    logger = new Logger({ level: "debug", scope: "guard", sinks: [memory.sink] });
    mkdirSync(workspace);
    mkdirSync(outside);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("rejects unsafe paths and symlink escapes", () => {
    const guard = createSafeFileGuard({ allowedRoots: [workspace], logger });
    const inside = join(workspace, "notes.txt");
    assert.equal(guard.assertPath(inside, { allowMissing: true }), inside);
    assert.equal(guard.assertPath(inside, { allowMissing: true }), join(workspace, "notes.txt"));
    assert.throws(() => guard.assertPath("relative.txt"), code("SEC_INSECURE_PATH"));
    assert.throws(() => guard.assertPath(""), code("SEC_INSECURE_PATH"));
    assert.throws(() => guard.assertPath(join(workspace, "a\0b")), code("SEC_INSECURE_PATH"));
    assert.throws(() => guard.assertPath(join(workspace, "..", "outside", "x.txt"), { allowMissing: true }), code("SEC_INSECURE_PATH"));
    assert.throws(() => guard.assertPath(join(outside, "x.txt"), { allowMissing: true }), code("SEC_INSECURE_PATH"));
    assert.equal(guard.assertPath(workspace), workspace);
    assert.throws(() => guard.assertPath(join(workspace, "missing.txt")), code("SEC_OPERATION_FAILED"));
    assert.throws(() => createSafeFileGuard({ allowedRoots: [join(root, "missing")] }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSafeFileGuard({ allowedRoots: "nope" as never }), code("SEC_INVALID_OPTION"));
    assert.throws(() => createSafeFileGuard({ allowedRoots: [workspace], confirm: "yes" as never }), code("SEC_INVALID_OPTION"));

    if (symlinkSafe) {
      const link = join(workspace, "escape");
      symlinkSync(outside, link, "dir");
      assert.throws(() => guard.assertPath(join(link, "secret.txt"), { allowMissing: true }), code("SEC_INSECURE_PATH"));
      assert.throws(() => guard.writeFileAtomic(join(link, "new.txt"), "x"), code("SEC_INSECURE_PATH"));
      assert.throws(() => guard.createDirectory(join(link, "sub"), { recursive: true }), code("SEC_INSECURE_PATH"));
      const targetInside = join(workspace, "real.txt");
      guard.writeFileAtomic(targetInside, "inside");
      const fileLink = join(workspace, "link.txt");
      symlinkSync(targetInside, fileLink);
      assert.equal(guard.readText(fileLink), "inside");
    }
  });

  it("writes atomically, reads, creates directories and never deletes without confirmation", async () => {
    const prompts: unknown[] = [];
    let allow = false;
    const guard: SafeFileGuard = createSafeFileGuard({
      allowedRoots: [workspace],
      logger,
      confirm: (prompt) => {
        prompts.push(prompt);
        return allow;
      },
    });
    const file = join(workspace, "notes.txt");
    assert.equal(guard.writeFileAtomic(file, "hello"), file);
    assert.equal(guard.readText(file), "hello");
    assert.deepEqual(guard.readBytes(file), Buffer.from("hello"));
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    guard.writeFileAtomic(file, "replaced");
    assert.equal(guard.readText(file), "replaced");
    guard.writeFileAtomic(file, Buffer.from("bytes"), { mode: 0o644 });
    assert.equal(guard.readText(file), "bytes");
    guard.writeFileAtomic(file, Buffer.from("utf16", "utf16le"), { mode: 0o600 });
    assert.equal(guard.readText(file, "utf16le"), "utf16");
    assert.throws(() => guard.readText(join(workspace, "missing.txt")), code("SEC_OPERATION_FAILED"));
    assert.throws(() => guard.writeFileAtomic(join(workspace, "missing-dir", "a.txt"), "x"), code("SEC_OPERATION_FAILED"));
    assert.throws(() => guard.writeFileAtomic(file, "x", { mode: 0o1000 }), code("SEC_INVALID_OPTION"));
    assert.throws(() => guard.writeFileAtomic(file, "x", { mode: 1.5 }), code("SEC_INVALID_OPTION"));

    const dir = join(workspace, "a", "b");
    assert.equal(guard.createDirectory(dir, { recursive: true }), dir);
    assert.equal(existsSync(dir), true);
    assert.throws(() => guard.createDirectory(dir), code("SEC_OPERATION_FAILED"));
    assert.equal(guard.createDirectory(join(workspace, "single")), join(workspace, "single"));
    assert.throws(() => guard.createDirectory(join(workspace, "x", "y")), code("SEC_OPERATION_FAILED"));

    await assert.rejects(guard.deleteFile(file), code("SEC_CONFIRMATION_REQUIRED"));
    assert.equal(existsSync(file), true);
    await assert.rejects(guard.deleteFile(file), code("SEC_CONFIRMATION_REQUIRED"));
    assert.equal(prompts.length, 2);
    assert.deepEqual(prompts[0], { operation: "files.delete", resource: file });
    allow = true;
    await guard.deleteFile(file);
    assert.equal(existsSync(file), false);
    assert.equal(prompts.length, 3);
    await assert.rejects(guard.deleteFile(join(workspace, "missing.txt")), code("SEC_OPERATION_FAILED"));
    await assert.rejects(guard.deleteFile(dir), code("SEC_OPERATION_FAILED"));
    await assert.rejects(guard.deleteFile("relative.txt"), code("SEC_INSECURE_PATH"));

    const noConfirm = createSafeFileGuard({ allowedRoots: [workspace] });
    noConfirm.writeFileAtomic(join(workspace, "keep.txt"), "keep");
    await assert.rejects(noConfirm.deleteFile(join(workspace, "keep.txt")), code("SEC_CONFIRMATION_REQUIRED"));
    await assert.rejects(
      noConfirm.deleteFile(join(workspace, "keep.txt"), { confirm: () => false }),
      code("SEC_CONFIRMATION_REQUIRED"),
    );
    await assert.rejects(
      noConfirm.deleteFile(join(workspace, "keep.txt"), {
        confirm: () => {
          throw new Error("UI closed");
        },
      }),
      code("SEC_OPERATION_FAILED"),
    );
    await noConfirm.deleteFile(join(workspace, "keep.txt"), { confirm: () => true });
    assert.equal(existsSync(join(workspace, "keep.txt")), false);
  });

  it("wires file access and audit into the security manager", async () => {
    let confirm = false;
    const security = createSecurityManager({ allowedRoots: [workspace], confirm: () => confirm, logger });
    const file = join(workspace, "report.txt");
    security.files.writeFileAtomic(file, "data");
    assert.equal(security.files.readText(file), "data");
    await assert.rejects(security.files.deleteFile(file), code("SEC_CONFIRMATION_REQUIRED"));
    confirm = true;
    await security.files.deleteFile(file);
    assert.equal(existsSync(file), false);
    assert.deepEqual(security.audit.list({ type: "file" }).map((event) => event.action), [
      "file.write",
      "file.read",
      "file.delete",
      "file.delete",
    ]);
    assert.equal(security.audit.list({ type: "file", success: false }).length, 1);
    assert.equal(security.audit.list({ type: "file", success: true }).length, 3);
  });
});
