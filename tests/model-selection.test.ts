import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createAIManager, createModelSelector } from "../modules/ai/index.ts";
import type { AIChatRequest, AIChatResponse, AIProvider } from "../modules/ai/types.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function fakeProvider(id: string, models: string[], defaultModel = models[0] ?? "none"): AIProvider & { requests: AIChatRequest[] } {
  let connected = false;
  const state = {
    id,
    defaultModel,
    requests: [] as AIChatRequest[],
    async connect(): Promise<void> {
      connected = true;
    },
    disconnect(): void {
      connected = false;
    },
    isConnected(): boolean {
      return connected;
    },
    async listModels(): Promise<string[]> {
      return models;
    },
    async chat(request: AIChatRequest): Promise<AIChatResponse> {
      state.requests.push(request);
      return { provider: id, model: request.model ?? defaultModel, content: "ok", finishReason: "stop", usage: null };
    },
  };
  return state;
}

describe("ai: model selection", () => {
  it("lists available models and selects the default", async () => {
    const alpha = fakeProvider("alpha", ["a-fast", "a-smart"]);
    const beta = fakeProvider("beta", ["b-pro"]);
    const manager = createAIManager({ providers: [beta, alpha] });
    const selector = createModelSelector({ manager, preferences: [{ taskType: "planning", provider: "beta", model: "b-pro" }] });
    await assert.rejects(selector.select(), code("AI_NOT_CONFIGURED"));
    await assert.rejects(selector.listAvailable().then(() => selector.select()), code("AI_NOT_CONFIGURED"));
    await manager.connect("beta");
    assert.deepEqual(await selector.listAvailable(), [{ provider: "beta", model: "b-pro" }]);
    assert.deepEqual(await selector.select(), { provider: "beta", model: "b-pro", reason: "default" });
    await manager.connect("alpha");
    const available = await selector.listAvailable();
    assert.equal(available.length, 3);
    assert.deepEqual(await selector.select(), { provider: "alpha", model: "a-fast", reason: "default" });
    assert.deepEqual(await selector.select({ taskType: "planning" }), { provider: "beta", model: "b-pro", reason: "preference" });
    assert.deepEqual(await selector.select({ taskType: "coding" }), { provider: "alpha", model: "a-fast", reason: "default" });
  });

  it("handles explicit provider and model requests", async () => {
    const alpha = fakeProvider("alpha", ["a-fast", "a-smart"]);
    const beta = fakeProvider("beta", ["b-pro"]);
    const manager = createAIManager({ providers: [alpha, beta] });
    await manager.connectAll();
    const selector = createModelSelector({
      manager,
      preferences: [
        { taskType: "coding", provider: "beta", model: "missing-model" },
        { taskType: "coding", provider: "alpha", model: "a-smart" },
      ],
    });
    assert.deepEqual(await selector.select({ providerId: "beta" }), { provider: "beta", model: "b-pro", reason: "provider-default" });
    assert.deepEqual(await selector.select({ providerId: "alpha" }), { provider: "alpha", model: "a-fast", reason: "provider-default" });
    assert.deepEqual(await selector.select({ providerId: "alpha", model: "a-smart" }), { provider: "alpha", model: "a-smart", reason: "requested" });
    assert.deepEqual(await selector.select({ model: "a-smart" }), { provider: "alpha", model: "a-smart", reason: "model" });
    assert.deepEqual(await selector.select({ taskType: "coding" }), { provider: "alpha", model: "a-smart", reason: "preference" });
    await assert.rejects(selector.select({ providerId: "alpha", model: "nope" }), code("AI_MODEL_NOT_FOUND"));
    await assert.rejects(selector.select({ model: "nope" }), code("AI_MODEL_NOT_FOUND"));
    await assert.rejects(selector.select({ providerId: "missing" }), code("AI_PROVIDER_NOT_FOUND"));
  });

  it("routes chat through the selected model and validates input", async () => {
    const alpha = fakeProvider("alpha", ["a-fast", "a-smart"], "a-smart");
    const manager = createAIManager({ providers: [alpha] });
    await manager.connectAll();
    const selector = createModelSelector({ manager });
    const reply = await selector.chat({ messages: [{ role: "user", content: "Hi" }] }, { providerId: "alpha" });
    assert.equal(reply.model, "a-smart");
    assert.equal(alpha.requests[0]?.model, "a-smart");
    assert.throws(() => createModelSelector(null as never), code("AI_INVALID_OPTION"));
    assert.throws(() => createModelSelector({ manager: {} as never }), code("AI_INVALID_OPTION"));
    assert.throws(() => createModelSelector({ manager, preferences: [{ taskType: "" }] as never }), code("AI_INVALID_OPTION"));
    await assert.rejects(selector.select(null as never), code("AI_INVALID_OPTION"));
    await assert.rejects(selector.select({ taskType: "" }), code("AI_INVALID_OPTION"));
    await assert.rejects(selector.select({ providerId: "" }), code("AI_INVALID_OPTION"));
    await manager.disconnect("alpha");
    await assert.rejects(selector.select({ providerId: "alpha" }), code("AI_NOT_CONFIGURED"));
    const empty = fakeProvider("empty", []);
    const manager2 = createAIManager({ providers: [empty] });
    await manager2.connectAll();
    await assert.rejects(createModelSelector({ manager: manager2 }).select(), code("AI_NOT_CONFIGURED"));
    await assert.rejects(createModelSelector({ manager: manager2 }).select({ providerId: "empty" }), code("AI_MODEL_NOT_FOUND"));
  });
});
