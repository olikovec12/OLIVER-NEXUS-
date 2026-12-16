import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createAIManager, createNaturalLanguageProcessor, parseNaturalLanguageIntent } from "../modules/ai/index.ts";
import type { AIChatRequest, AIChatResponse, AIProvider } from "../modules/ai/types.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function fakeProvider(content: string, requests: AIChatRequest[] = []): AIProvider {
  let connected = false;
  return {
    id: "fake",
    defaultModel: "fake-model",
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
      return ["fake-model"];
    },
    async chat(request: AIChatRequest): Promise<AIChatResponse> {
      requests.push(request);
      return { provider: "fake", model: "fake-model", content, finishReason: "stop", usage: null };
    },
  };
}

const validIntent = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    goal: "Back up the project folder",
    actions: [{ type: "backup", target: "/projects/demo", details: "Copy files to the cloud" }],
    constraints: ["Do not delete local files"],
    requiresConfirmation: false,
    ...extra,
  });

describe("ai: natural language", () => {
  it("parses valid intents and code fences", () => {
    const intent = parseNaturalLanguageIntent(validIntent());
    assert.deepEqual(intent, {
      goal: "Back up the project folder",
      actions: [{ type: "backup", target: "/projects/demo", details: "Copy files to the cloud" }],
      constraints: ["Do not delete local files"],
      requiresConfirmation: false,
    });
    const fenced = parseNaturalLanguageIntent("```json\n" + validIntent() + "\n```");
    assert.equal(fenced.goal, "Back up the project folder");
    const defaults = parseNaturalLanguageIntent(JSON.stringify({ goal: "Sync", actions: [{ type: "sync" }] }));
    assert.deepEqual(defaults, {
      goal: "Sync",
      actions: [{ type: "sync", target: null, details: "" }],
      constraints: [],
      requiresConfirmation: false,
    });
  });

  it("rejects invalid AI responses", () => {
    assert.throws(() => parseNaturalLanguageIntent(42 as never), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent("not json"), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent("[]"), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent("{}"), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent(validIntent({ goal: "  " })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent(validIntent({ actions: "no" })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent(validIntent({ actions: [{ type: "" }] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent(validIntent({ actions: [{ type: "x", target: 3 }] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent(validIntent({ constraints: [1] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseNaturalLanguageIntent(validIntent({ requiresConfirmation: "yes" })), code("AI_RESPONSE_INVALID"));
  });

  it("interprets requests through the AI manager", async () => {
    const requests: AIChatRequest[] = [];
    const manager = createAIManager({ providers: [fakeProvider(validIntent({ requiresConfirmation: true }), requests)] });
    await manager.connectAll();
    const processor = createNaturalLanguageProcessor({ manager });
    const result = await processor.interpret("Back up the project folder", { context: "Project demo", providerId: "fake" });
    assert.equal(result.provider, "fake");
    assert.equal(result.model, "fake-model");
    assert.equal(result.intent.requiresConfirmation, true);
    assert.equal(result.intent.actions[0]?.type, "backup");
    assert.equal(requests.length, 1);
    assert.match(requests[0]?.messages[0]?.content ?? "", /Project demo/);
    assert.match(requests[0]?.system ?? "", /JSON/);
  });

  it("validates options and connection state", async () => {
    const manager = createAIManager({ providers: [fakeProvider("not json")] });
    const processor = createNaturalLanguageProcessor({ manager });
    assert.throws(() => createNaturalLanguageProcessor(null as never), code("AI_INVALID_OPTION"));
    assert.throws(() => createNaturalLanguageProcessor({ manager: {} as never }), code("AI_INVALID_OPTION"));
    await assert.rejects(processor.interpret(""), code("AI_INVALID_OPTION"));
    await assert.rejects(processor.interpret("   "), code("AI_INVALID_OPTION"));
    await assert.rejects(processor.interpret("Hi", null as never), code("AI_INVALID_OPTION"));
    await assert.rejects(processor.interpret("Hi", { providerId: "" }), code("AI_INVALID_OPTION"));
    await assert.rejects(processor.interpret("Hi", { context: 5 as never }), code("AI_INVALID_OPTION"));
    await assert.rejects(processor.interpret("Hi"), code("AI_NOT_CONFIGURED"));
    await manager.connectAll();
    await assert.rejects(processor.interpret("Hi"), code("AI_RESPONSE_INVALID"));
  });
});
