import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  decideRecovery,
  retryDelay,
  validateRetryPolicy,
  withRetry,
  type RecoveryInfo,
  type RetryPolicy,
} from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);
const policy = (overrides: Partial<RetryPolicy> = {}): RetryPolicy => ({
  maxAttempts: 3,
  initialDelayMs: 100,
  multiplier: 2,
  maxDelayMs: 250,
  ...overrides,
});

describe("workflow: error recovery", () => {
  it("validates retry policies and computes delays", () => {
    assert.deepEqual(validateRetryPolicy(policy()), policy());
    assert.throws(() => validateRetryPolicy(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy([] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy(policy({ maxAttempts: 0 })), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy(policy({ maxAttempts: 1.5 })), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy(policy({ maxAttempts: Number.NaN })), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy(policy({ initialDelayMs: -1 })), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy(policy({ multiplier: 0.5 })), code("WF_INVALID_OPTION"));
    assert.throws(() => validateRetryPolicy(policy({ maxDelayMs: -1 })), code("WF_INVALID_OPTION"));
    assert.equal(retryDelay(1, policy()), 100);
    assert.equal(retryDelay(2, policy()), 200);
    assert.equal(retryDelay(3, policy()), 250);
    assert.throws(() => retryDelay(0, policy()), code("WF_INVALID_OPTION"));
    assert.throws(() => retryDelay(1.5, policy()), code("WF_INVALID_OPTION"));
    assert.throws(() => retryDelay(1, null as never), code("WF_INVALID_OPTION"));
  });

  it("decides retry or abort", () => {
    assert.deepEqual(decideRecovery(1, policy()), { action: "retry", delayMs: 100, attempt: 1 });
    assert.deepEqual(decideRecovery(2, policy()), { action: "retry", delayMs: 200, attempt: 2 });
    assert.deepEqual(decideRecovery(3, policy()), { action: "abort", delayMs: 0, attempt: 3 });
    assert.deepEqual(decideRecovery(9, policy()), { action: "abort", delayMs: 0, attempt: 9 });
    assert.equal(decideRecovery(1, policy({ maxAttempts: 1 })).action, "abort");
    assert.throws(() => decideRecovery(0, policy()), code("WF_INVALID_OPTION"));
    assert.throws(() => decideRecovery(1, [] as never), code("WF_INVALID_OPTION"));
  });

  it("retries until success and reports retries", async () => {
    const waits: number[] = [];
    const retries: RecoveryInfo[] = [];
    const attempts: number[] = [];
    const value = await withRetry(
      (attempt) => {
        attempts.push(attempt);
        if (attempt < 3) throw new Error(`fail ${attempt}`);
        return `ok-${attempt}`;
      },
      policy(),
      {
        sleep: (ms) => {
          waits.push(ms);
        },
        onRetry: (info) => {
          retries.push(info);
        },
      },
    );
    assert.equal(value, "ok-3");
    assert.deepEqual(attempts, [1, 2, 3]);
    assert.deepEqual(waits, [100, 200]);
    assert.deepEqual(retries.map((item) => [item.attempt, item.delayMs, item.error.message]), [
      [1, 100, "fail 1"],
      [2, 200, "fail 2"],
    ]);
    assert.equal(retries[0]?.maxAttempts, 3);
    assert.equal(await withRetry(() => "first", policy()), "first");
  });

  it("fails with WF_STEP_FAILED after the last attempt", async () => {
    const waits: number[] = [];
    let calls = 0;
    await assert.rejects(
      withRetry(
        () => {
          calls += 1;
          throw "plain string";
        },
        policy(),
        {
          sleep: (ms) => {
            waits.push(ms);
          },
        },
      ),
      (error: unknown) => {
        assert.equal(isNexusError(error, "WF_STEP_FAILED"), true);
        assert.match((error as Error).message, /plain string/);
        assert.equal((error as { details?: Record<string, unknown> }).details?.attempts, 3);
        assert.equal((error as Error & { cause?: Error }).cause instanceof Error, true);
        return true;
      },
    );
    assert.equal(calls, 3);
    assert.deepEqual(waits, [100, 200]);
    let single = 0;
    await assert.rejects(
      withRetry(
        () => {
          single += 1;
          throw new Error("boom");
        },
        policy({ maxAttempts: 1 }),
      ),
      code("WF_STEP_FAILED"),
    );
    assert.equal(single, 1);
  });

  it("validates withRetry arguments", async () => {
    await assert.rejects(withRetry(null as never, policy()), code("WF_INVALID_OPTION"));
    await assert.rejects(withRetry(() => null, null as never), code("WF_INVALID_OPTION"));
    await assert.rejects(withRetry(() => null, policy(), null as never), code("WF_INVALID_OPTION"));
    await assert.rejects(withRetry(() => null, policy(), [] as never), code("WF_INVALID_OPTION"));
    await assert.rejects(withRetry(() => null, policy(), { sleep: 1 as never }), code("WF_INVALID_OPTION"));
    await assert.rejects(withRetry(() => null, policy(), { onRetry: 1 as never }), code("WF_INVALID_OPTION"));
  });
});
