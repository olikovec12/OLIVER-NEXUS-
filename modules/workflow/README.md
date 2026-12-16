# modules/workflow/

The Workflow Engine.

- `generator.ts` — workflow generation from a task plan (Task 23), see
  `GENERATOR.md`. `generateWorkflow(plan, options?)` turns the steps of a
  `TaskPlan` into task blocks in dependency order and adds one edge per
  dependency.
- `blocks.ts` — visual block types and the block registry (Task 24), see
  `BLOCKS.md`. Built-in blocks: `start`, `task`, `condition`, `end`.
- `connections.ts` — blocks and port connections with validation (Task 25),
  see `CONNECTIONS.md`. `createConnectionManager()` checks ports, port types,
  duplicates and cycles.
- `execution.ts` — workflow execution (Task 26), see `EXECUTION.md`.
  `createWorkflowExecutor({ run, confirm? })` runs a draft in dependency
  order and requires confirmation for destructive blocks.
- `recovery.ts` — error recovery (Task 27), see `RECOVERY.md`. `withRetry`
  retries a failed step with an exponential backoff policy.
- `history.ts` — workflow history (Task 28), see `HISTORY.md`.
  `createWorkflowHistory()` keeps an in-memory list of runs with a size limit.
- `autosave.ts` — workflow autosave (Task 29), see `AUTOSAVE.md`.
  `createAutoSaver({ save, delayMs? })` saves the newest draft after a
  debounce delay and supports `flush()`.

Workflow engine tasks 23–29 are done. Next: cloud storage.
