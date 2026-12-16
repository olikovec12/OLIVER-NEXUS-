import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createMemorySink, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createConnectorInstallationManager } from "../modules/connectors/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function makePackage(root: string, id: string, manifest: Record<string, unknown> = {}): string {
  const dir = join(root, `pkg-${id}`);
  mkdirSync(join(dir, "lib"), { recursive: true });
  writeFileSync(join(dir, "connector.json"), JSON.stringify({
    id,
    name: "Package",
    version: "1.2.3",
    application: "blender",
    ...manifest,
  }));
  writeFileSync(join(dir, "lib", "main.txt"), "code");
  return dir;
}

describe("connectors: installation", () => {
  let root: string;
  let installRoot: string;
  let now: Date;
  const clock = () => new Date(now);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-connector-install-"));
    installRoot = join(root, "installed");
    now = new Date("2026-01-01T00:00:00.000Z");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("installs a connector package, keeps the registry and lists it", () => {
    const memory = createMemorySink();
    const source = makePackage(root, "blender");
    const manager = createConnectorInstallationManager({
      installRoot,
      clock,
      logger: new Logger({ level: "debug", sinks: [memory.sink] }),
    });
    assert.equal(manager.isInstalled("blender"), false);
    const record = manager.installFromDirectory(source);
    assert.equal(record.id, "blender");
    assert.equal(record.version, "1.2.3");
    assert.equal(record.installedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(record.path, join(installRoot, "blender"));
    assert.equal(existsSync(join(record.path, "connector.json")), true);
    assert.equal(existsSync(join(record.path, "lib", "main.txt")), true);
    assert.equal(manager.isInstalled("blender"), true);
    assert.deepEqual(manager.get("blender"), record);
    assert.deepEqual(manager.list().map((item) => item.id), ["blender"]);
    assert.equal(manager.installRoot, installRoot);
    assert.ok(memory.entries.some((entry) => entry.message.includes("Connector installed")));

    const recreated = createConnectorInstallationManager({ installRoot, clock });
    assert.deepEqual(recreated.list(), [record]);
    assert.equal(JSON.parse(readFileSync(join(installRoot, "installed.json"), "utf8")).version, 1);
  });

  it("rejects duplicates unless overwrite is set and supports multiple connectors", () => {
    const manager = createConnectorInstallationManager({ installRoot, clock });
    manager.installFromDirectory(makePackage(root, "blender"));
    assert.throws(() => manager.installFromDirectory(makePackage(root, "blender")), code("CONN_DUPLICATE"));
    const updated = manager.installFromDirectory(makePackage(root, "blender", { version: "2.0.0" }), { overwrite: true });
    assert.equal(updated.version, "2.0.0");
    assert.equal(manager.get("blender").version, "2.0.0");
    manager.installFromDirectory(makePackage(root, "unreal"));
    assert.deepEqual(manager.list().map((item) => item.id), ["blender", "unreal"]);
  });

  it("validates packages, manifests and options", () => {
    const manager = createConnectorInstallationManager({ installRoot, clock });
    assert.throws(() => manager.installFromDirectory(join(root, "missing")), code("CONN_INSTALL_FAILED"));
    const noManifest = join(root, "empty");
    mkdirSync(noManifest);
    assert.throws(() => manager.installFromDirectory(noManifest), code("CONN_INSTALL_FAILED"));
    const broken = join(root, "broken");
    mkdirSync(broken);
    writeFileSync(join(broken, "connector.json"), "{not json");
    assert.throws(() => manager.installFromDirectory(broken), code("CONN_INSTALL_FAILED"));
    const traverse = join(root, "traverse");
    mkdirSync(traverse);
    writeFileSync(join(traverse, "connector.json"), JSON.stringify({ id: "../escape", name: "x", version: "1.0.0", application: "a" }));
    assert.throws(() => manager.installFromDirectory(traverse), code("CONN_INSTALL_FAILED"));
    const badVersion = join(root, "badversion");
    mkdirSync(badVersion);
    writeFileSync(join(badVersion, "connector.json"), JSON.stringify({ id: "ok", name: "x", version: "v1", application: "a" }));
    assert.throws(() => manager.installFromDirectory(badVersion), code("CONN_INSTALL_FAILED"));
    assert.throws(() => manager.installFromDirectory(""), code("CONN_INVALID_OPTION"));
    assert.throws(() => manager.get("Missing Id"), code("CONN_INVALID_OPTION"));
    assert.throws(() => manager.get("ghost"), code("CONN_NOT_FOUND"));
    assert.throws(() => createConnectorInstallationManager(null as never), code("CONN_INVALID_OPTION"));
    assert.throws(() => createConnectorInstallationManager({ installRoot: "" }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createConnectorInstallationManager({ installRoot, logger: {} as never }), code("CONN_INVALID_OPTION"));
    assert.throws(() => createConnectorInstallationManager({ installRoot, clock: "no" as never }), code("CONN_INVALID_OPTION"));
  });

  it("requires confirmation before uninstalling and removes installed files", () => {
    const manager = createConnectorInstallationManager({ installRoot, clock });
    const record = manager.installFromDirectory(makePackage(root, "blender"));
    assert.throws(() => manager.uninstall("blender"), code("SEC_CONFIRMATION_REQUIRED"));
    assert.throws(() => manager.uninstall("blender", { confirm: false }), code("SEC_CONFIRMATION_REQUIRED"));
    assert.equal(existsSync(record.path), true);
    assert.equal(manager.uninstall("blender", { confirm: true }), true);
    assert.equal(existsSync(record.path), false);
    assert.equal(manager.isInstalled("blender"), false);
    assert.deepEqual(manager.list(), []);
    assert.throws(() => manager.uninstall("blender", { confirm: true }), code("CONN_NOT_FOUND"));

    const recreated = createConnectorInstallationManager({ installRoot, clock });
    assert.deepEqual(recreated.list(), []);
  });

  it("reports a damaged registry without crashing", () => {
    createConnectorInstallationManager({ installRoot, clock });
    writeFileSync(join(installRoot, "installed.json"), "{broken");
    assert.throws(() => createConnectorInstallationManager({ installRoot, clock }), code("CONN_INSTALL_FAILED"));
    writeFileSync(join(installRoot, "installed.json"), JSON.stringify({ connectors: [{ id: "x", version: "1.0.0", path: "/etc/passwd" }] }));
    assert.throws(() => createConnectorInstallationManager({ installRoot, clock }), code("CONN_INSTALL_FAILED"));
  });
});
