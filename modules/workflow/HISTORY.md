# Workflow history (Task 28)

`createWorkflowHistory({ maxEntries? })` keeps a list of workflow runs in
memory. It does not write files.

```ts
const history = createWorkflowHistory({ maxEntries: 50 });
const entry = history.record(historyEntryFromResult(result));
history.list({ workflow: "Backup", status: "completed" });
```

## Entry

```ts
{
  id: "run-1",             // added by record()
  workflow: string,
  status: "completed" | "failed" | "cancelled",
  startedAt: string,       // valid date string
  finishedAt: string,      // valid date string
  steps: [{ blockId, label, status: "completed", output }],
  error: { code: string, message: string } | null,
}
```

`historyEntryFromResult(result)` builds an input from a successful
`WorkflowExecutionResult`.

## Methods

- `record(input)` — checks the input and returns a frozen entry.
- `list({ workflow?, status? })` — entries in insertion order (oldest first).
- `get(id)`, `remove(id)`, `clear()`, `count()`.
- When the list is full, `record` drops the oldest entry.

## Errors

- `WF_INVALID_OPTION` — bad options or filters, or a bad input to
  `historyEntryFromResult`.
- `WF_HISTORY_FAILED` — bad entry fields: empty workflow, unknown status, bad
  date, bad step or bad error object.
- `WF_NOT_FOUND` — unknown entry id in `get` or `remove`.
