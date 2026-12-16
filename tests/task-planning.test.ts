import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createAIManager, createTaskPlanner, orderTasks, parseTaskPlan } from "../modules/ai/index.ts";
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

const validPlan = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    goal: "Back up and clean a project",
    steps: [
      { id: "backup", title: "Back up", description: "Upload the folder", connector: "cloud", operation: "uploadFile" },
      { id: "clean", title: "Clean", description: "Delete temp files", dependsOn: ["backup"], destructive: true },
      { id: "finish", title: "Report", description: "Write the report", dependsOn: ["clean"] },
    ],
    notes: ["Ask before cleaning"],
    ...extra,
  });

describe("ai: task planning", () => {
  it("parses plans and orders steps by dependency", () => {
    const plan = parseTaskPlan(validPlan());
    assert.equal(plan.goal, "Back up and clean a project");
    assert.equal(plan.steps[0]?.connector, "cloud");
    assert.equal(plan.steps[1]?.destructive, true);
    assert.equal(plan.steps[2]?.connector, null);
    assert.deepEqual(plan.notes, ["Ask before cleaning"]);
    const shuffled = parseTaskPlan(
      JSON.stringify({
        goal: "Shuffle",
        steps: [
          { id: "c", title: "C", description: "", dependsOn: ["b"] },
          { id: "a", title: "A", description: "" },
          { id: "b", title: "B", description: "", dependsOn: ["a"] },
        ],
      }),
    );
    assert.deepEqual(orderTasks(shuffled).map((step) => step.id), ["a", "b", "c"]);
    const fenced = parseTaskPlan("```json\n" + validPlan() + "\n```");
    assert.equal(fenced.steps.length, 3);
  });

  it("rejects invalid plans and dependency cycles", () => {
    assert.throws(() => parseTaskPlan("no json"), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan("[]"), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "", steps: [] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: "no" })), code("AI_PLAN_FAILED"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: 1 }] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "a", title: "A", description: "", dependsOn: [1] }] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "a", title: "A", description: "", destructive: "yes" }] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "a", title: "A", description: "" }], notes: [1] })), code("AI_RESPONSE_INVALID"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "Bad Id", title: "A", description: "" }] })), code("AI_PLAN_FAILED"));
    assert.throws(
      () => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "a", title: "A", description: "" }, { id: "a", title: "B", description: "" }] })),
      code("AI_PLAN_FAILED"),
    );
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "a", title: "A", description: "", dependsOn: ["missing"] }] })), code("AI_PLAN_FAILED"));
    assert.throws(() => parseTaskPlan(JSON.stringify({ goal: "x", steps: [{ id: "a", title: "A", description: "", dependsOn: ["a"] }] })), code("AI_PLAN_FAILED"));
    assert.throws(
      () =>
        parseTaskPlan(
          JSON.stringify({
            goal: "x",
            steps: [
              { id: "a", title: "A", description: "", dependsOn: ["b"] },
              { id: "b", title: "B", description: "", dependsOn: ["a"] },
            ],
          }),
        ),
      code("AI_PLAN_FAILED"),
    );
    assert.throws(() => orderTasks({ goal: "x", steps: [], notes: [] }), code("AI_PLAN_FAILED"));
    assert.throws(() => orderTasks(null as never), code("AI_PLAN_FAILED"));
  });

  it("creates plans through the AI manager and validates input", async () => {
    const requests: AIChatRequest[] = [];
    const manager = createAIManager({ providers: [fakeProvider(validPlan(), requests)] });
    const planner = createTaskPlanner({ manager });
    await assert.rejects(planner.plan("Back up"), code("AI_NOT_CONFIGURED"));
    await manager.connectAll();
    const result = await planner.plan("Back up and clean", { context: "Project demo", providerId: "fake" });
    assert.equal(result.provider, "fake");
    assert.equal(result.model, "fake-model");
    assert.equal(result.plan.goal, "Back up and clean a project");
    assert.deepEqual(result.ordered.map((step) => step.id), ["backup", "clean", "finish"]);
    assert.match(requests[0]?.messages[0]?.content ?? "", /Project demo/);
    assert.match(requests[0]?.system ?? "", /JSON/);
    assert.throws(() => createTaskPlanner(null as never), code("AI_INVALID_OPTION"));
    assert.throws(() => createTaskPlanner({ manager: {} as never }), code("AI_INVALID_OPTION"));
    await assert.rejects(planner.plan(""), code("AI_INVALID_OPTION"));
    await assert.rejects(planner.plan("   "), code("AI_INVALID_OPTION"));
    await assert.rejects(planner.plan("x", null as never), code("AI_INVALID_OPTION"));
    await assert.rejects(planner.plan("x", { providerId: "" }), code("AI_INVALID_OPTION"));
    await assert.rejects(planner.plan("x", { context: 1 as never }), code("AI_INVALID_OPTION"));
    const bad = createAIManager({ providers: [fakeProvider("not json")] });
    await bad.connectAll();
    await assert.rejects(createTaskPlanner({ manager: bad }).plan("x"), code("AI_RESPONSE_INVALID"));
  });
});
