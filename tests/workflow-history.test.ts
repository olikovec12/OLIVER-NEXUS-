import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  createWorkflowHistory,
  historyEntryFromResult,
  WorkflowHistoryImpl,
  type WorkflowHistoryInput,
  type WorkflowStepResult,
} from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

const step: WorkflowStepResult = { blockId: "a", label: "Task a", status: "completed", output: 1 };

function entry(overrides: Partial<WorkflowHistoryInput> = {}): WorkflowHistoryInput {
  return {
    workflow: "Demo flow",
    status: "completed",
    startedAt: "2026-01-01T10:00:00.000Z",
    finishedAt: "2026-01-01T10:00:05.000Z",
    steps: [step],
    error: null,
    ...overrides,
  };
}

describe("workflow: history", () => {
  it("records entries, filters and drops the oldest ones", () => {
    const history = createWorkflowHistory({ maxEntries: 2 });
    assert.ok(history instanceof WorkflowHistoryImpl);
    const first = history.record(entry());
    assert.equal(first.id, "run-1");
    assert.equal(first.workflow, "Demo flow");
    assert.equal(Object.isFrozen(first), true);
    const second = history.record(entry({ workflow: "Other", status: "failed", error: { code: "WF_STEP_FAILED", message: "boom" } }));
    assert.equal(second.id, "run-2");
    assert.deepEqual(second.error, { code: "WF_STEP_FAILED", message: "boom" });
    assert.equal(history.count(), 2);
    assert.deepEqual(history.list().map((item) => item.id), ["run-1", "run-2"]);
    assert.deepEqual(history.list({ workflow: "Other" }).map((item) => item.id), ["run-2"]);
    assert.deepEqual(history.list({ status: "completed" }).map((item) => item.id), ["run-1"]);
    assert.deepEqual(history.list({ workflow: "Nope" }), []);
    const third = history.record(entry({ workflow: "Third", status: "cancelled" }));
    assert.equal(third.id, "run-3");
    assert.equal(history.count(), 2);
    assert.deepEqual(history.list().map((item) => item.id), ["run-2", "run-3"]);
    assert.throws(() => history.get("run-1"), code("WF_NOT_FOUND"));
    assert.equal(history.get("run-3").workflow, "Third");
    history.remove("run-2");
    assert.deepEqual(history.list().map((item) => item.id), ["run-3"]);
    assert.throws(() => history.remove("run-2"), code("WF_NOT_FOUND"));
    history.clear();
    assert.equal(history.count(), 0);
    assert.equal(history.record(entry({ error: undefined })).error, null);
  });

  it("validates options, filters, entries and result conversion", () => {
    assert.deepEqual(createWorkflowHistory().list(), []);
    assert.throws(() => createWorkflowHistory(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowHistory([] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowHistory({ maxEntries: 0 }), code("WF_INVALID_OPTION"));
    assert.throws(() => createWorkflowHistory({ maxEntries: 1.5 }), code("WF_INVALID_OPTION"));
    const history = createWorkflowHistory();
    assert.throws(() => history.list(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => history.list({ workflow: 1 as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => history.list({ status: "bad" as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => history.record(null as never), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ workflow: " " })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ status: "bad" as never })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ startedAt: "not a date" })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ finishedAt: "" })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ steps: "no" as never })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ steps: [null as never] })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ steps: [{ ...step, blockId: "" }] })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ steps: [{ ...step, label: "" }] })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ steps: [{ ...step, status: "failed" as never }] })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ error: [] as never })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ error: { code: "", message: "x" } })), code("WF_HISTORY_FAILED"));
    assert.throws(() => history.record(entry({ error: { code: "X", message: 1 as never } })), code("WF_HISTORY_FAILED"));
    const input = historyEntryFromResult({
      workflow: "Demo flow",
      status: "completed",
      steps: [step],
      startedAt: "2026-01-01T10:00:00.000Z",
      finishedAt: "2026-01-01T10:00:05.000Z",
    });
    assert.deepEqual(input, entry());
    assert.equal(history.record(input).status, "completed");
    assert.throws(() => historyEntryFromResult(null as never), code("WF_INVALID_OPTION"));
  });
});
