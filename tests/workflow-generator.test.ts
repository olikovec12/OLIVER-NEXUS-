import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import type { TaskPlan } from "../modules/ai/index.ts";
import { generateWorkflow } from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function samplePlan(): TaskPlan {
  return {
    goal: "Back up and clean a project",
    notes: ["Ask before cleaning"],
    steps: [
      { id: "clean", title: "Clean", description: "Delete temp files", dependsOn: ["backup"], connector: null, operation: null, destructive: true },
      { id: "backup", title: "Back up", description: "Upload the folder", dependsOn: [], connector: "cloud", operation: "uploadFile", destructive: false },
      { id: "finish", title: "Report", description: "Write the report", dependsOn: ["clean"], connector: null, operation: null, destructive: false },
    ],
  };
}

describe("workflow: generator", () => {
  it("maps plan steps to task blocks and dependency edges", () => {
    const plan = samplePlan();
    const draft = generateWorkflow(plan);
    assert.equal(draft.name, "Back up and clean a project");
    assert.equal(draft.description, "");
    assert.equal(draft.goal, "Back up and clean a project");
    assert.deepEqual(draft.blocks.map((block) => block.id), ["backup", "clean", "finish"]);
    assert.deepEqual(draft.blocks[0], {
      id: "backup",
      type: "task",
      label: "Back up",
      config: { taskId: "backup", connector: "cloud", operation: "uploadFile", description: "Upload the folder", destructive: false },
    });
    assert.equal(draft.blocks[1]?.config.destructive, true);
    assert.equal(draft.blocks[2]?.config.connector, null);
    assert.deepEqual(draft.edges, [
      { from: "backup", to: "clean" },
      { from: "clean", to: "finish" },
    ]);
    assert.deepEqual(plan.steps[0]?.dependsOn, ["backup"]);
  });

  it("splits dependencies, removes duplicate edges and accepts options", () => {
    const plan: TaskPlan = {
      goal: "Diamond",
      notes: [],
      steps: [
        { id: "a", title: "A", description: "", dependsOn: [], connector: null, operation: null, destructive: false },
        { id: "b", title: "B", description: "", dependsOn: ["a", "a"], connector: null, operation: null, destructive: false },
        { id: "c", title: "C", description: "", dependsOn: ["a"], connector: null, operation: null, destructive: false },
        { id: "d", title: "D", description: "", dependsOn: ["b", "c"], connector: null, operation: null, destructive: false },
      ],
    };
    const draft = generateWorkflow(plan, { name: "  Diamond flow  ", description: "Runs four steps" });
    assert.equal(draft.name, "Diamond flow");
    assert.equal(draft.description, "Runs four steps");
    assert.equal(draft.blocks.length, 4);
    assert.equal(draft.edges.length, 4);
    assert.deepEqual(
      draft.edges.map((edge) => `${edge.from}->${edge.to}`),
      ["a->b", "a->c", "b->d", "c->d"],
    );
  });

  it("rejects invalid plans with WF_PLAN_INVALID", () => {
    assert.throws(() => generateWorkflow(null as never), code("WF_PLAN_INVALID"));
    assert.throws(() => generateWorkflow([] as never), code("WF_PLAN_INVALID"));
    assert.throws(() => generateWorkflow({ goal: "", steps: [], notes: [] }), code("WF_PLAN_INVALID"));
    assert.throws(() => generateWorkflow({ goal: "x", steps: "no", notes: [] } as never), code("WF_PLAN_INVALID"));
    assert.throws(() => generateWorkflow({ goal: "x", steps: [], notes: [] }), code("WF_PLAN_INVALID"));
    assert.throws(
      () => generateWorkflow({ goal: "x", steps: [{ id: "a", title: " ", description: "" }], notes: [] } as never),
      code("WF_PLAN_INVALID"),
    );
    assert.throws(
      () => generateWorkflow({ goal: "x", steps: [{ id: "a", title: "A" }], notes: [] } as never),
      code("WF_PLAN_INVALID"),
    );
    assert.throws(
      () => generateWorkflow({ goal: "x", steps: [{ id: "Bad Id", title: "A", description: "" }], notes: [] } as never),
      code("WF_PLAN_INVALID"),
    );
    assert.throws(
      () =>
        generateWorkflow({
          goal: "x",
          steps: [
            { id: "a", title: "A", description: "", dependsOn: [] },
            { id: "a", title: "B", description: "", dependsOn: [] },
          ],
          notes: [],
        } as never),
      code("WF_PLAN_INVALID"),
    );
    assert.throws(
      () =>
        generateWorkflow({
          goal: "x",
          steps: [
            { id: "a", title: "A", description: "", dependsOn: ["missing"] },
          ],
          notes: [],
        } as never),
      code("WF_PLAN_INVALID"),
    );
    assert.throws(
      () =>
        generateWorkflow({
          goal: "x",
          steps: [
            { id: "a", title: "A", description: "", dependsOn: ["b"] },
            { id: "b", title: "B", description: "", dependsOn: ["a"] },
          ],
          notes: [],
        } as never),
      code("WF_PLAN_INVALID"),
    );
  });

  it("rejects invalid options with WF_INVALID_OPTION", () => {
    const plan = samplePlan();
    assert.throws(() => generateWorkflow(plan, null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => generateWorkflow(plan, [] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => generateWorkflow(plan, { name: "  " }), code("WF_INVALID_OPTION"));
    assert.throws(() => generateWorkflow(plan, { name: 1 as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => generateWorkflow(plan, { description: 1 as never }), code("WF_INVALID_OPTION"));
  });
});
