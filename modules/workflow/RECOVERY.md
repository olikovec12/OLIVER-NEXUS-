# Error recovery (Task 27)

`recovery.ts` adds retry logic for workflow steps.

```ts
const result = await withRetry(
  () => runStep(),
  { maxAttempts: 3, initialDelayMs: 500, multiplier: 2, maxDelayMs: 4000 },
  { onRetry: ({ attempt, delayMs }) => log(`retry ${attempt} in ${delayMs} ms`) },
);
```

## Retry policy

- `maxAttempts` — total tries, integer of at least 1.
- `initialDelayMs` — delay before the second try, at least 0.
- `multiplier` — delay factor for each next try, at least 1.
- `maxDelayMs` — upper limit for the delay.

`validateRetryPolicy(policy)` checks these fields. `retryDelay(attempt, policy)`
returns `min(maxDelayMs, round(initialDelayMs * multiplier^(attempt - 1)))`.
`decideRecovery(attempt, policy)` returns `{ action: "retry", delayMs }` while
tries remain, or `{ action: "abort", delayMs: 0 }` after the last try.

## `withRetry`

- Calls `operation(attempt)` with a 1-based attempt number.
- On failure, waits for the computed delay and tries again.
- `sleep(ms)` replaces the default timer. `onRetry(info)` runs before each wait.
- After the last try it throws `WF_STEP_FAILED` with the last error as `cause`.

## Errors

- `WF_INVALID_OPTION` — bad policy, bad attempt number, bad operation or bad
  `withRetry` options.
- `WF_STEP_FAILED` — all attempts failed.
