import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { Logger, isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  createWorkflowExecutor,
  validateWorkflowDraft,
  WorkflowExecutorImpl,
  type WorkflowBlockDraft,
  type WorkflowDraft,
} from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function taskBlock(id: string, destructive = false): WorkflowBlockDraft {
  return {
    id,
    type: "task",
    label: `Task ${id}`,
    config: { taskId: id, connector: null, operation: null, description: "", destructive },
  };
}

function draft(blocks: WorkflowBlockDraft[], edges: WorkflowDraft["edges"]): WorkflowDraft {
  return { name: "Demo flow", description: "Test flow", goal: "Demo", blocks, edges };
}

const simple = (): WorkflowDraft =>
  draft(
    [taskBlock("c"), taskBlock("a"), taskBlock("b")],
    [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ],
  );

describe("workflow: execution", () => {
  it("runs blocks in dependency order and collects outputs", async () => {
    const order: string[] = [];
    const seenOutputs: string[] = [];
    const executor = createWorkflowExecutor({
      run: async (block, context) => {
        order.push(block.id);
        seenOutputs.push([...context.outputs.keys()].join(","));
        assert.equal(context.workflow, "Demo flow");
        return `out-${block.id}`;
      },
      logger: new Logger({ scope: "test" }),
    });
    assert.ok(executor instanceof WorkflowExecutorImpl);
    const result = await executor.execute(simple());
    assert.deepEqual(order, ["a", "b", "c"]);
    assert.deepEqual(seenOutputs, ["", "a", "a,b"]);
    assert.equal(result.workflow, "Demo flow");
    assert.equal(result.status, "completed");
    assert.deepEqual(result.steps.map((step) => step.blockId), ["a", "b", "c"]);
    assert.deepEqual(result.steps.map((step) => step.output), ["out-a", "out-b", "out-c"]);
    assert.equal(result.steps[0]?.label, "Task a");
    assert.equal(Number.isNaN(Date.parse(result.startedAt)), false);
    assert.equal(Number.isNaN(Date.parse(result.finishedAt)), false);
    const syncResult = await createWorkflowExecutor({ run: (block) => block.id }).execute(draft([taskBlock("x")], []));
    assert.equal(syncResult.steps[0]?.output, "x");
  });

  it("requires confirmation for destructive blocks", async () => {
    const flow = draft([taskBlock("a"), taskBlock("b", true)], [{ from: "a", to: "b" }]);
    const ran: string[] = [];
    const withoutConfirm = createWorkflowExecutor({
      run: (block) => {
        ran.push(block.id);
      },
    });
    await assert.rejects(withoutConfirm.execute(flow), (error: unknown) => {
      assert.equal(isNexusError(error, "WF_EXECUTION_FAILED"), true);
      assert.equal((error as { details?: Record<string, unknown> }).details?.blockId, "b");
      return true;
    });
    assert.deepEqual(ran, ["a"]);
    ran.length = 0;
    const asked: string[] = [];
    const declined = createWorkflowExecutor({
      run: (block) => {
        ran.push(block.id);
      },
      confirm: (block) => {
        asked.push(block.id);
        return false;
      },
    });
    await assert.rejects(declined.execute(flow), code("WF_CANCELLED"));
    assert.deepEqual(asked, ["b"]);
    assert.deepEqual(ran, ["a"]);
    ran.length = 0;
    const approved = createWorkflowExecutor({
      run: (block) => {
        ran.push(block.id);
        return block.id;
      },
      confirm: async () => true,
    });
    const result = await approved.execute(flow);
    assert.deepEqual(ran, ["a", "b"]);
    assert.equal(result.steps.length, 2);
    const throwingConfirm = createWorkflowExecutor({
      run: () => null,
      confirm: () => {
        throw new Error("UI closed");
      },
    });
    await assert.rejects(throwingConfirm.execute(flow), code("WF_EXECUTION_FAILED"));
  });

  it("stops on the first failed step", async () => {
    const ran: string[] = [];
    const executor = createWorkflowExecutor({
      run: (block) => {
        ran.push(block.id);
        if (block.id === "b") throw new Error("disk full");
        return block.id;
      },
    });
    await assert.rejects(executor.execute(simple()), (error: unknown) => {
      assert.equal(isNexusError(error, "WF_STEP_FAILED"), true);
      assert.match((error as Error).message, /disk full/);
      assert.equal((error as { details?: Record<string, unknown> }).details?.blockId, "b");
      return true;
    });
    assert.deepEqual(ran, ["a", "b"]);
  });

  it("rejects invalid drafts with WF_INVALID", () => {
    assert.throws(() => validateWorkflowDraft(null as never), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft([] as never), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft({ ...draft([taskBlock("a")], []), name: " " }), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft({ ...draft([taskBlock("a")], []), description: 1 as never }), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft({ ...draft([taskBlock("a")], []), goal: 1 as never }), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft(draft([], [])), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft({ ...draft([taskBlock("a")], []), blocks: "no" as never }), code("WF_INVALID"));
    assert.throws(
      () => validateWorkflowDraft({ ...draft([taskBlock("a")], []), blocks: [null as never] }),
      code("WF_INVALID"),
    );
    assert.throws(
      () => validateWorkflowDraft({ ...draft([taskBlock("a")], []), blocks: [taskBlock("")] }),
      code("WF_INVALID"),
    );
    assert.throws(() => validateWorkflowDraft(draft([taskBlock("a"), taskBlock("a")], [])), code("WF_INVALID"));
    assert.throws(
      () => validateWorkflowDraft({ ...draft([taskBlock("a")], []), blocks: [{ ...taskBlock("a"), type: "start" as never }] }),
      code("WF_INVALID"),
    );
    assert.throws(
      () => validateWorkflowDraft({ ...draft([taskBlock("a")], []), blocks: [{ ...taskBlock("a"), label: " " }] }),
      code("WF_INVALID"),
    );
    assert.throws(
      () => validateWorkflowDraft({ ...draft([taskBlock("a")], []), blocks: [{ ...taskBlock("a"), config: null as never }] }),
      code("WF_INVALID"),
    );
    assert.throws(
      () =>
        validateWorkflowDraft({
          ...draft([taskBlock("a")], []),
          blocks: [{ ...taskBlock("a"), config: { taskId: "a", connector: null, operation: null, description: "", destructive: "yes" as never } }],
        }),
      code("WF_INVALID"),
    );
    assert.throws(() => validateWorkflowDraft({ ...draft([taskBlock("a")], []), edges: "no" as never }), code("WF_INVALID"));
    assert.throws(() => validateWorkflowDraft(draft([taskBlock("a")], [null as never])), code("WF_INVALID"));
    assert.throws(
      () => validateWorkflowDraft(draft([taskBlock("a")], [{ from: "a", to: 1 as never }])),
      code("WF_INVALID"),
    );
    assert.throws(
      () => validateWorkflowDraft(draft([taskBlock("a")], [{ from: "a", to: "missing" }])),
      code("WF_INVALID"),
    );
    assert.throws(
      () => validateWorkflowDraft(draft([taskBlock("a")], [{ from: "a", to: "a" }])),
      code("WF_INVALID"),
    );
    assert.throws(
      () =>
        validateWorkflowDraft(
          draft(
            [taskBlock("a"), taskBlock("b")],
            [
              { from: "a", to: "b" },
              { from: "b", to: "a" },
            ],
          ),
        ),
      code("WF_INVALID"),
    );
    const normalized = validateWorkflowDraft({
      ...draft([taskBlock("a")], []),
      blocks: [{ ...taskBlock("a"), config: {} as never }],
    });
    assert.deepEqual(normalized.blocks[0]?.config, { taskId: "a", connector: null, operation: null, description: "", destructive: false });
  });

  it("validates executor options", () => {
    assert.throws(() => createWorkflowExecutor(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowExecutor([] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowExecutor({} as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowExecutor({ run: "no" as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowExecutor({ run: () => null, confirm: "no" as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowExecutor({ run: () => null, logger: {} as never }), code("WF_INVALID_OPTION"));
  });
});
