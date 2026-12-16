import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { Logger, isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  AutoSaverImpl,
  createAutoSaver,
  type AutoSaveTimer,
  type WorkflowDraft,
} from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function sampleDraft(name = "Demo flow"): WorkflowDraft {
  return {
    name,
    description: "",
    goal: "Demo",
    blocks: [
      {
        id: "a",
        type: "task",
        label: "Task a",
        config: { taskId: "a", connector: null, operation: null, description: "", destructive: false },
      },
    ],
    edges: [],
  };
}

function fakeTimer(): AutoSaveTimer & { fire: () => void; delay: number; clears: number; active: boolean } {
  let handler: (() => void) | null = null;
  const state = {
    delay: -1,
    clears: 0,
    get active(): boolean {
      return handler !== null;
    },
    setTimeout(callback: () => void, ms: number): unknown {
      handler = callback;
      state.delay = ms;
      return { id: 1 };
    },
    clearTimeout(): void {
      handler = null;
      state.clears += 1;
    },
    fire(): void {
      const current = handler;
      handler = null;
      current?.();
    },
  };
  return state;
}

describe("workflow: autosave", () => {
  it("debounces drafts, saves the newest one and supports cancel", async () => {
    const timer = fakeTimer();
    const saved: string[] = [];
    const saver = createAutoSaver({
      save: (draft) => {
        saved.push(draft.name);
      },
      delayMs: 250,
      timer,
    });
    assert.ok(saver instanceof AutoSaverImpl);
    assert.equal(saver.hasPending(), false);
    assert.equal(await saver.flush(), false);
    saver.schedule(sampleDraft("First"));
    assert.equal(saver.hasPending(), true);
    assert.equal(saver.pending()?.name, "First");
    assert.equal(timer.delay, 250);
    assert.equal(timer.active, true);
    saver.schedule(sampleDraft("Second"));
    assert.equal(timer.active, true);
    assert.equal(timer.clears, 1);
    timer.fire();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(saved, ["Second"]);
    assert.equal(saver.hasPending(), false);
    assert.equal(saver.pending(), null);
    saver.schedule(sampleDraft("Third"));
    assert.equal(await saver.flush(), true);
    assert.deepEqual(saved, ["Second", "Third"]);
    assert.equal(saver.hasPending(), false);
    saver.schedule(sampleDraft("Fourth"));
    saver.cancel();
    assert.equal(saver.hasPending(), false);
    assert.equal(timer.active, false);
    assert.equal(await saver.flush(), false);
    assert.deepEqual(saved, ["Second", "Third"]);
  });

  it("handles background and flush failures", async () => {
    const timer = fakeTimer();
    const errors: string[] = [];
    let fail = true;
    let saved = 0;
    const saver = createAutoSaver({
      save: (draft) => {
        if (fail) throw new Error(`cannot write ${draft.name}`);
        saved += 1;
      },
      timer,
      onError: (error) => {
        errors.push(error.message);
      },
      logger: new Logger({ scope: "test" }),
    });
    saver.schedule(sampleDraft("Broken"));
    timer.fire();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(errors, ["cannot write Broken"]);
    assert.equal(saver.hasPending(), true);
    await assert.rejects(saver.flush(), (error: unknown) => {
      assert.equal(isNexusError(error, "WF_AUTOSAVE_FAILED"), true);
      assert.match((error as Error).message, /cannot write Broken/);
      return true;
    });
    assert.equal(saver.hasPending(), true);
    fail = false;
    assert.equal(await saver.flush(), true);
    assert.equal(saved, 1);
    assert.equal(saver.hasPending(), false);
    const silent = createAutoSaver({ save: () => undefined, timer });
    silent.schedule(sampleDraft("Quiet"));
    timer.fire();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(silent.hasPending(), false);
  });

  it("validates options and drafts", () => {
    assert.throws(() => createAutoSaver(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver([] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({} as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: "no" as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: () => undefined, delayMs: -1 }), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: () => undefined, delayMs: Number.NaN }), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: () => undefined, onError: 1 as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: () => undefined, logger: {} as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: () => undefined, timer: {} as never }), code("WF_INVALID_OPTION"));
    assert.throws(() => createAutoSaver({ save: () => undefined, timer: null as never }), code("WF_INVALID_OPTION"));
    const saver = createAutoSaver({ save: () => undefined });
    assert.throws(() => saver.schedule(null as never), code("WF_INVALID"));
    assert.throws(() => saver.schedule({ ...sampleDraft(), name: "" }), code("WF_INVALID"));
    saver.schedule(sampleDraft());
    saver.cancel();
  });
});
