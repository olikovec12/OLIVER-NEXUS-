# Workflow autosave (Task 29)

`createAutoSaver({ save, delayMs?, onError?, timer?, logger? })` saves a
workflow draft after a debounce delay. More `schedule` calls replace the
pending draft and restart the timer, so only the newest draft is saved.

```ts
const saver = createAutoSaver({
  save: (draft) => writeDraftFile(draft),
  delayMs: 500,
  onError: (error) => showWarning(error.message),
});
saver.schedule(draft); // timer starts
await saver.flush();   // saves now, returns true
```

## Methods

- `schedule(draft)` — checks the draft with `validateWorkflowDraft`, stores it
  and restarts the timer.
- `pending()` / `hasPending()` — the draft waiting to be saved.
- `flush()` — cancels the timer and saves now. Returns `false` when nothing
  is pending. On failure it throws `WF_AUTOSAVE_FAILED` and keeps the draft.
- `cancel()` — drops the pending draft and stops the timer.

## Errors and background saves

- A failed background save calls `onError(error)` or logs a warning. The
  draft stays pending for a later `flush`.
- A failed `flush` throws `WF_AUTOSAVE_FAILED`.
- Bad options throw `WF_INVALID_OPTION`. Bad drafts throw `WF_INVALID`.
- `timer` can replace the default `setTimeout` / `clearTimeout` in tests.
