import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError } from "../core/engine/index.ts";
import { createAIManager, createTaskPlanner, createAIAgentManager } from "../modules/ai/index.ts";
import type { AIChatRequest, AIChatResponse, AIProvider } from "../modules/ai/types.ts";

const validPlan = (): string =>
  JSON.stringify({
    goal: "Back up and clean a project",
    steps: [
      { id: "backup", title: "Back up", description: "Upload the folder", connector: "cloud", operation: "uploadFile" },
      { id: "finish", title: "Report", description: "Write the report", dependsOn: ["backup"] },
    ],
    notes: [],
  });

function fakeProvider(requests: AIChatRequest[] = []): AIProvider {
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
      const system = request.system ?? "";
      let content = "OK";
      if (system.includes("plan desktop automation tasks")) content = validPlan();
      return { provider: "fake", model: "fake-model", content, finishReason: "stop", usage: null };
    },
  };
}

describe("ai: agents", () => {
  it("runs a plan through executor and reviewer agents", async () => {
    const requests: AIChatRequest[] = [];
    const manager = createAIManager({ providers: [fakeProvider(requests)] });
    await manager.connectAll();
    const planner = createTaskPlanner({ manager });
    const agents = createAIAgentManager({ manager, planner });
    const progress: string[] = [];
    const result = await agents.run({
      goal: "Back up and clean",
      providerId: "fake",
      onProgress: (event) => progress.push(event.type),
    });
    assert.equal(result.ok, true);
    assert.equal(result.stopped, false);
    assert.equal(result.steps.length, 2);
    assert.equal(result.steps[0]?.ok, true);
    assert.match(progress.join(","), /run-started/);
    assert.match(progress.join(","), /plan-created/);
    assert.match(progress.join(","), /run-completed/);
  });

  it("stops a run when requested", async () => {
    const requests: AIChatRequest[] = [];
    const manager = createAIManager({ providers: [fakeProvider(requests)] });
    await manager.connectAll();
    const planner = createTaskPlanner({ manager });
    const agents = createAIAgentManager({ manager, planner });
    const resultPromise = agents.run({ goal: "Back up and clean", providerId: "fake" });
    agents.stop();
    const result = await resultPromise;
    assert.equal(result.stopped, true);
  });

  it("validates constructor and run options", async () => {
    const manager = createAIManager();
    const planner = createTaskPlanner({ manager });
    assert.throws(() => createAIAgentManager(null as never), (error: unknown) => isNexusError(error));
    assert.throws(() => createAIAgentManager({ manager: {} as never, planner }), (error: unknown) => isNexusError(error));
    assert.throws(() => createAIAgentManager({ manager, planner: {} as never }), (error: unknown) => isNexusError(error));
    const agents = createAIAgentManager({ manager, planner });
    await assert.rejects(agents.run(null as never), (error: unknown) => isNexusError(error));
    await assert.rejects(agents.run({ goal: "" }), (error: unknown) => isNexusError(error));
  });
});
