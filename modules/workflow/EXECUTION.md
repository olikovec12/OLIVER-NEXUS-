# Workflow execution (Task 26)

`createWorkflowExecutor({ run, confirm?, logger? })` runs a `WorkflowDraft`
from the generator. Blocks run one by one in dependency order. A block runs
only after all blocks that point to it are completed.

```ts
const executor = createWorkflowExecutor({
  run: (block, { outputs }) => runTask(block.config, outputs),
  confirm: async (block) => askUser(`Run destructive block ${block.label}?`),
});
const result = await executor.execute(draft);
```

## Options

- `run(block, { workflow, outputs })` — required. Runs one task block and
  returns its output. May be async. `outputs` is a `Map` of block id to output
  for all blocks completed so far.
- `confirm(block)` — called before a block with `config.destructive === true`.
  Must return `true` (or a promise of `true`) to continue.
- `logger` — optional `Logger`.

## Rules

- The draft is checked before any block runs.
- A destructive block without `confirm` fails with `WF_EXECUTION_FAILED`.
- A destructive block that `confirm` rejects stops with `WF_CANCELLED`.
- The first failed `run` stops the workflow with `WF_STEP_FAILED`. A failure
  stops all later blocks. Completed blocks are not rolled back.
- `validateWorkflowDraft(draft)` is exported for pre-checks.

## Result

```ts
{
  workflow: string,
  status: "completed",
  steps: [{ blockId, label, status: "completed", output }],
  startedAt: string,  // ISO time
  finishedAt: string,
}
```

## Errors

- `WF_INVALID_OPTION` — bad executor options.
- `WF_INVALID` — bad draft: no blocks, bad block or edge fields, duplicate
  block id, unknown edge block, self-edge or cycle.
- `WF_EXECUTION_FAILED` — destructive block without confirmation, or the
  `confirm` callback threw.
- `WF_CANCELLED` — user did not confirm a destructive block.
- `WF_STEP_FAILED` — the `run` callback threw.
