import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createAIManager, createChatGPTProvider, createClaudeProvider, validateProvider } from "../modules/ai/index.ts";
import type { AIChatRequest, AIChatResponse, AIProvider } from "../modules/ai/types.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function fakeProvider(id: string, options: { failConnect?: boolean } = {}): AIProvider & { connected: boolean; requests: AIChatRequest[] } {
  const state = {
    id,
    defaultModel: `${id}-model`,
    connected: false,
    requests: [] as AIChatRequest[],
    async connect(): Promise<void> {
      if (options.failConnect === true) throw new Error("connect failed");
      state.connected = true;
    },
    disconnect(): void {
      state.connected = false;
    },
    isConnected(): boolean {
      return state.connected;
    },
    async listModels(): Promise<string[]> {
      return [`${id}-a`, `${id}-b`];
    },
    async chat(request: AIChatRequest): Promise<AIChatResponse> {
      state.requests.push(request);
      return { provider: id, model: state.defaultModel, content: `reply from ${id}`, finishReason: "stop", usage: null };
    },
  };
  return state;
}

describe("ai: manager", () => {
  it("validates options and providers", () => {
    assert.throws(() => createAIManager(null as never), code("AI_INVALID_OPTION"));
    assert.throws(() => createAIManager({ logger: "no" as never }), code("AI_INVALID_OPTION"));
    assert.throws(() => createAIManager({ providers: "no" as never }), code("AI_INVALID_OPTION"));
    assert.throws(() => validateProvider(null), code("AI_INVALID_PROVIDER"));
    assert.throws(() => validateProvider({ id: "Bad Id" }), code("AI_INVALID_PROVIDER"));
    assert.throws(() => validateProvider({ id: "ok", defaultModel: "" }), code("AI_INVALID_PROVIDER"));
    assert.throws(() => validateProvider({ id: "ok", defaultModel: "m", connect() {} }), code("AI_INVALID_PROVIDER"));
  });

  it("registers, lists and removes providers", () => {
    const manager = createAIManager({ logger: new Logger({ scope: "test" }), providers: [fakeProvider("zeta"), fakeProvider("alpha")] });
    assert.deepEqual(manager.list(), [
      { id: "alpha", defaultModel: "alpha-model", connected: false },
      { id: "zeta", defaultModel: "zeta-model", connected: false },
    ]);
    assert.equal(manager.has("alpha"), true);
    assert.equal(manager.get("zeta").defaultModel, "zeta-model");
    assert.throws(() => manager.register(fakeProvider("alpha")), code("AI_PROVIDER_DUPLICATE"));
    assert.throws(() => manager.get("missing"), code("AI_PROVIDER_NOT_FOUND"));
    assert.throws(() => manager.get(""), code("AI_INVALID_OPTION"));
    assert.equal(manager.unregister("zeta"), true);
    assert.equal(manager.has("zeta"), false);
    assert.throws(() => manager.unregister("zeta"), code("AI_PROVIDER_NOT_FOUND"));
  });

  it("connects providers and routes listModels and chat", async () => {
    const alpha = fakeProvider("alpha");
    const beta = fakeProvider("beta");
    const manager = createAIManager({ providers: [beta, alpha] });
    await assert.rejects(manager.chat({ messages: [{ role: "user", content: "Hi" }] }), code("AI_NOT_CONFIGURED"));
    await assert.rejects(manager.listModels(), code("AI_NOT_CONFIGURED"));
    await assert.rejects(manager.chat({ messages: [{ role: "user", content: "Hi" }] }, "alpha"), code("AI_NOT_CONFIGURED"));
    assert.deepEqual(await manager.connectAll(), ["alpha", "beta"]);
    assert.deepEqual(await manager.connectAll(), []);
    assert.deepEqual(await manager.listModels("beta"), { provider: "beta", models: ["beta-a", "beta-b"] });
    assert.deepEqual(await manager.listModels(), { provider: "alpha", models: ["alpha-a", "alpha-b"] });
    const reply = await manager.chat({ messages: [{ role: "user", content: "Hi" }] });
    assert.equal(reply.content, "reply from alpha");
    const betaReply = await manager.chat({ messages: [{ role: "user", content: "Yo" }] }, "beta");
    assert.equal(betaReply.provider, "beta");
    assert.equal(beta.requests.length, 1);
    assert.equal(manager.disconnect("beta").connected, false);
    assert.throws(() => manager.disconnect("beta"), code("AI_INVALID_OPTION"));
    await manager.connect("beta");
  });

  it("keeps provider errors unchanged", async () => {
    const failing = fakeProvider("failing", { failConnect: true });
    const manager = createAIManager({ providers: [failing] });
    await assert.rejects(manager.connect("failing"), /connect failed/);
    const broken = createChatGPTProvider({ env: {}, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "{}" }) });
    const manager2 = createAIManager();
    manager2.register(broken);
    await assert.rejects(manager2.connect("chatgpt"), code("AI_NOT_CONFIGURED"));
    const claude = createClaudeProvider({ env: {}, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "{}" }) });
    manager2.register(claude);
    await assert.rejects(manager2.connect("claude"), code("AI_NOT_CONFIGURED"));
  });

  it("disconnects all providers and on unregister", async () => {
    const alpha = fakeProvider("alpha");
    const beta = fakeProvider("beta");
    const manager = createAIManager({ providers: [alpha, beta] });
    await manager.connectAll();
    manager.disconnectAll();
    assert.equal(alpha.isConnected(), false);
    assert.equal(beta.isConnected(), false);
    await manager.connectAll();
    manager.unregister("alpha");
    assert.equal(alpha.isConnected(), false);
    assert.deepEqual(await manager.chat({ messages: [{ role: "user", content: "Hi" }] }).then((r) => r.provider), "beta");
  });
});
