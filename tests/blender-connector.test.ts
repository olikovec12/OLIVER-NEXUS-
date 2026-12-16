import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createConnectorManager } from "../modules/connectors/index.ts";
import { BLENDER_MANIFEST, createBlenderConnector } from "../modules/connectors/blender/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function setup(outputs: Record<string, { stdout?: string; stderr?: string; exitCode?: number }> = {}, extra: Record<string, unknown> = {}) {
  const calls: { executable: string; args: string[]; timeoutMs: number }[] = [];
  const connector = createBlenderConnector({
    executable: "/opt/blender/blender",
    pathExists: () => true,
    runner: (executable, args, timeoutMs) => {
      calls.push({ executable, args: [...args], timeoutMs });
      const key = args[0] ?? "";
      const preset = outputs[key] ?? { stdout: key === "--version" ? "Blender 4.2.1\n" : "NEXUS_BLENDER_OK\n", stderr: "", exitCode: 0 };
      return { stdout: preset.stdout ?? "", stderr: preset.stderr ?? "", exitCode: preset.exitCode ?? 0 };
    },
    ...extra,
  });
  return { connector, calls };
}

describe("connectors: blender", () => {
  it("declares the Blender manifest and validates options", () => {
    assert.equal(BLENDER_MANIFEST.id, "blender");
    assert.equal(BLENDER_MANIFEST.application, "blender");
    assert.deepEqual(BLENDER_MANIFEST.operations.map((op) => op.name), ["ping", "version", "runScript"]);
    assert.equal(BLENDER_MANIFEST.operations.find((op) => op.name === "runScript")?.destructive, true);
    assert.throws(() => createBlenderConnector(null as never), code("CONN_INVALID_OPTION"));
    assert.throws(() => createBlenderConnector({ timeoutMs: 0 }), code("CONN_INVALID_OPTION"));
  });

  it("connects with the executable, runs version, ping and health", async () => {
    const { connector, calls } = setup();
    const manager = createConnectorManager();
    manager.register(connector);
    await manager.connect("blender");
    assert.equal(calls[0]?.executable, "/opt/blender/blender");
    assert.deepEqual(calls[0]?.args, ["--version"]);
    assert.equal(calls[0]?.timeoutMs, 120_000);
    assert.equal(await manager.health("blender"), true);
    const version = await manager.execute<{ version: string; output: string }>("blender", "version", null);
    assert.equal(version.version, "4.2.1");
    assert.equal(version.output, "Blender 4.2.1");
    const ping = await manager.execute<{ ok: boolean }>("blender", "ping", null);
    assert.deepEqual(ping, { ok: true, output: "NEXUS_BLENDER_OK" });
    await manager.disconnect("blender");
    assert.equal(await manager.health("blender"), false);
    await assert.rejects(manager.execute("blender", "version", null), code("CONN_NOT_CONNECTED"));
  });

  it("runs scripts with --python-expr and --python and validates input", async () => {
    const { connector, calls } = setup();
    const manager = createConnectorManager();
    manager.register(connector);
    await manager.connect("blender");
    const expr = await manager.execute<{ stdout: string; exitCode: number }>("blender", "runScript", { script: "print(1+1)" });
    assert.deepEqual(expr, { stdout: "NEXUS_BLENDER_OK\n", stderr: "", exitCode: 0 });
    assert.deepEqual(calls[1]?.args, ["--background", "--python-expr", "print(1+1)"]);
    await manager.execute("blender", "runScript", { scriptPath: "scripts/build.py" });
    assert.deepEqual(calls[2]?.args, ["--background", "--python", "scripts/build.py"]);
    await assert.rejects(manager.execute("blender", "runScript", null), code("CONN_INVALID"));
    await assert.rejects(manager.execute("blender", "runScript", {}), code("CONN_INVALID"));
    await assert.rejects(manager.execute("blender", "runScript", { script: "a", scriptPath: "b" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("blender", "open", null), code("CONN_OPERATION_UNKNOWN"));
  });

  it("reports missing executables and non-zero exits", async () => {
    const missing = createConnectorManager();
    missing.register(createBlenderConnector({ env: { PATH: "/usr/bin" }, pathExists: () => false }));
    await assert.rejects(missing.connect("blender"), code("CONN_CONNECTION_FAILED"));

    const failing = setup({ "--version": { stdout: "Blender 4.2.1\n" }, "--background": { stdout: "", stderr: "Traceback", exitCode: 1 } });
    const manager = createConnectorManager();
    manager.register(failing.connector);
    await manager.connect("blender");
    await assert.rejects(manager.execute("blender", "runScript", { script: "boom" }), code("CONN_EXECUTION_FAILED"));
    assert.equal(await manager.health("blender"), false);

    const noVersion = setup({ "--version": { stdout: "unknown program\n" } });
    const manager2 = createConnectorManager();
    manager2.register(noVersion.connector);
    await assert.rejects(manager2.connect("blender"), code("CONN_CONNECTION_FAILED"));
  });

  it("finds blender on PATH and through BLENDER_PATH", async () => {
    const checked: string[] = [];
    const seen: string[] = [];
    const make = createBlenderConnector({
      env: { PATH: "/usr/local/bin:/usr/bin", BLENDER_PATH: "/custom/blender" },
      pathExists: (path) => { checked.push(path); return path === "/usr/local/bin/blender"; },
      runner: (executable, args) => { seen.push(`${executable} ${args[0]}`); return { stdout: "Blender 4.2.0", stderr: "", exitCode: 0 }; },
    });
    const manager = createConnectorManager();
    manager.register(make);
    await manager.connect("blender");
    assert.ok(checked.includes("/usr/local/bin/blender"));
    assert.equal(seen[0], "/usr/local/bin/blender --version");
  });
});
