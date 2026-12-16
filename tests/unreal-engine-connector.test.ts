import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createConnectorManager } from "../modules/connectors/index.ts";
import { UNREAL_MANIFEST, createUnrealConnector } from "../modules/connectors/unreal/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function setup(outputs: { stdout?: string; stderr?: string; exitCode?: number } = {}, extra: Record<string, unknown> = {}) {
  const calls: { executable: string; args: string[]; timeoutMs: number }[] = [];
  const connector = createUnrealConnector({
    executable: "/opt/UnrealEditor-Cmd",
    projectPath: "/projects/demo.uproject",
    pathExists: () => true,
    runner: (executable, args, timeoutMs) => {
      calls.push({ executable, args: [...args], timeoutMs });
      return {
        stdout: outputs.stdout ?? "NEXUS_UNREAL_OK\nEngine version: 5.4.2\n",
        stderr: outputs.stderr ?? "",
        exitCode: outputs.exitCode ?? 0,
      };
    },
    ...extra,
  });
  return { connector, calls };
}

describe("connectors: unreal engine", () => {
  it("declares the Unreal manifest and validates options", () => {
    assert.equal(UNREAL_MANIFEST.id, "unreal-engine");
    assert.equal(UNREAL_MANIFEST.application, "unreal-engine");
    assert.deepEqual(UNREAL_MANIFEST.operations.map((op) => op.name), ["ping", "version", "runScript"]);
    assert.equal(UNREAL_MANIFEST.operations.find((op) => op.name === "runScript")?.destructive, true);
    assert.throws(() => createUnrealConnector(null as never), code("CONN_INVALID_OPTION"));
    assert.throws(() => createUnrealConnector({ timeoutMs: -1 }), code("CONN_INVALID_OPTION"));
  });

  it("connects, pings, reads the version and checks health", async () => {
    const { connector, calls } = setup();
    const manager = createConnectorManager();
    manager.register(connector);
    await manager.connect("unreal-engine");
    assert.equal(await manager.health("unreal-engine"), true);
    const ping = await manager.execute<{ ok: boolean; output: string }>("unreal-engine", "ping", null);
    assert.equal(ping.ok, true);
    const version = await manager.execute<{ version: string; output: string }>("unreal-engine", "version", null);
    assert.equal(version.version, "5.4.2");
    const args = calls[1]?.args ?? [];
    assert.equal(args[0], "/projects/demo.uproject");
    assert.equal(args[1], "-run=pythonscript");
    assert.ok(args[2]?.startsWith("-script="));
    assert.ok(args.includes("-unattended"));
    assert.ok(args.includes("-nullrhi"));
    assert.equal(calls[1]?.timeoutMs, 300_000);
    await manager.disconnect("unreal-engine");
    await assert.rejects(manager.execute("unreal-engine", "ping", null), code("CONN_NOT_CONNECTED"));
  });

  it("runs scripts and validates input and project path", async () => {
    const { connector, calls } = setup();
    const manager = createConnectorManager();
    manager.register(connector);
    await manager.connect("unreal-engine");
    const result = await manager.execute<{ exitCode: number }>("unreal-engine", "runScript", { script: "print(1)" });
    assert.equal(result.exitCode, 0);
    assert.ok(calls[0]?.args.includes("-script=print(1)"));
    await manager.execute("unreal-engine", "runScript", { scriptPath: "/scripts/build.py", projectPath: "/other.uproject" });
    assert.equal(calls[1]?.args[0], "/other.uproject");
    assert.ok(calls[1]?.args.includes("-script=/scripts/build.py"));
    await assert.rejects(manager.execute("unreal-engine", "runScript", null), code("CONN_INVALID"));
    await assert.rejects(manager.execute("unreal-engine", "runScript", { script: "a", scriptPath: "b" }), code("CONN_INVALID"));
    await assert.rejects(manager.execute("unreal-engine", "compile", null), code("CONN_OPERATION_UNKNOWN"));
  });

  it("reports missing executables, failed starts and non-zero exits", async () => {
    const missing = createConnectorManager();
    missing.register(createUnrealConnector({ env: { PATH: "/usr/bin" }, pathExists: () => false }));
    await assert.rejects(missing.connect("unreal-engine"), code("CONN_CONNECTION_FAILED"));

    const failing = setup({ stdout: "", stderr: "Commandlet failed", exitCode: 3 });
    const manager = createConnectorManager();
    manager.register(failing.connector);
    await manager.connect("unreal-engine");
    await assert.rejects(manager.execute("unreal-engine", "runScript", { script: "boom" }), code("CONN_EXECUTION_FAILED"));
    assert.equal(await manager.health("unreal-engine"), false);

    const crashing = createConnectorManager();
    crashing.register(createUnrealConnector({ executable: "/opt/UnrealEditor-Cmd", pathExists: () => true, runner: () => { throw new Error("spawn failed"); } }));
    await crashing.connect("unreal-engine");
    await assert.rejects(crashing.execute("unreal-engine", "ping", null), code("CONN_EXECUTION_FAILED"));
  });

  it("finds UnrealEditor-Cmd through an engine root or PATH", async () => {
    const seen: string[] = [];
    const fromEngine = createConnectorManager();
    fromEngine.register(createUnrealConnector({
      env: { UNREAL_ENGINE_PATH: "/opt/UE_5.4", PATH: "" },
      pathExists: (path) => path === "/opt/UE_5.4/Engine/Binaries/Linux/UnrealEditor-Cmd",
      runner: (executable, args) => { seen.push(`${executable}|${args.length}`); return { stdout: "NEXUS_UNREAL_OK", stderr: "", exitCode: 0 }; },
    }));
    await fromEngine.connect("unreal-engine");
    await fromEngine.execute("unreal-engine", "ping", null);
    assert.ok(seen[0]?.startsWith("/opt/UE_5.4/Engine/Binaries/Linux/UnrealEditor-Cmd|"));

    const fromPath = createConnectorManager();
    fromPath.register(createUnrealConnector({
      env: { PATH: "/usr/local/bin" },
      pathExists: (path) => path === "/usr/local/bin/UnrealEditor-Cmd",
      runner: () => ({ stdout: "NEXUS_UNREAL_OK", stderr: "", exitCode: 0 }),
    }));
    await fromPath.connect("unreal-engine");
    assert.equal(fromPath.get("unreal-engine").state, "connected");
  });
});
