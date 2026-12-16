import { Logger, NexusError, toError } from "../../core/engine/index.ts";
import { validateWorkflowDraft } from "./execution.ts";
import type { WorkflowDraft } from "./generator.ts";

export type AutoSaveWriter = (draft: WorkflowDraft) => Promise<void> | void;

export interface AutoSaveTimer {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AutoSaverOptions {
  /** Writes one workflow draft. Called after the delay or on `flush`. */
  readonly save: AutoSaveWriter;
  /** Debounce delay in milliseconds. Defaults to 500. */
  readonly delayMs?: number;
  /** Called when a background save fails. Without it, errors go to the logger. */
  readonly onError?: (error: Error) => void;
  /** Custom timer for tests. Defaults to `setTimeout` / `clearTimeout`. */
  readonly timer?: AutoSaveTimer;
  readonly logger?: Logger;
}

const defaultTimer: AutoSaveTimer = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Saves the latest workflow draft after a debounce delay. */
export class AutoSaverImpl {
  readonly #save: AutoSaveWriter;
  readonly #delayMs: number;
  readonly #onError: ((error: Error) => void) | undefined;
  readonly #timer: AutoSaveTimer;
  readonly #logger: Logger;
  #pending: WorkflowDraft | null = null;
  #handle: unknown = null;
  #timerActive = false;

  constructor(options: AutoSaverOptions) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("WF_INVALID_OPTION", "AutoSaver options must be an object");
    }
    if (typeof options.save !== "function") {
      throw new NexusError("WF_INVALID_OPTION", "save must be a function", { details: { field: "save" } });
    }
    const delayMs = options.delayMs === undefined ? 500 : options.delayMs;
    if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs < 0) {
      throw new NexusError("WF_INVALID_OPTION", "delayMs must be a number of at least 0", { details: { field: "delayMs" } });
    }
    if (options.onError !== undefined && typeof options.onError !== "function") {
      throw new NexusError("WF_INVALID_OPTION", "onError must be a function", { details: { field: "onError" } });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("WF_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (
      options.timer !== undefined &&
      (typeof options.timer !== "object" ||
        options.timer === null ||
        typeof options.timer.setTimeout !== "function" ||
        typeof options.timer.clearTimeout !== "function")
    ) {
      throw new NexusError("WF_INVALID_OPTION", "timer must have setTimeout and clearTimeout", { details: { field: "timer" } });
    }
    this.#save = options.save;
    this.#delayMs = delayMs;
    this.#onError = options.onError;
    this.#timer = options.timer === undefined ? defaultTimer : options.timer;
    this.#logger =
      options.logger === undefined ? new Logger({ scope: "workflow:autosave" }) : options.logger.child("workflow:autosave");
  }

  /** Checks the draft and schedules a save. A newer draft replaces the pending one. */
  schedule(draft: WorkflowDraft): void {
    const valid = validateWorkflowDraft(draft);
    this.#clearTimer();
    this.#pending = valid;
    this.#handle = this.#timer.setTimeout(() => {
      this.#handle = null;
      this.#timerActive = false;
      void this.#backgroundSave();
    }, this.#delayMs);
    this.#timerActive = true;
  }

  pending(): WorkflowDraft | null {
    return this.#pending;
  }

  hasPending(): boolean {
    return this.#pending !== null;
  }

  /** Drops the pending draft and cancels the timer. */
  cancel(): void {
    this.#clearTimer();
    this.#pending = null;
  }

  /** Saves the pending draft now. Returns `false` when nothing is pending. */
  async flush(): Promise<boolean> {
    const draft = this.#pending;
    if (draft === null) return false;
    this.#clearTimer();
    try {
      await this.#save(draft);
    } catch (error) {
      const failure = toError(error);
      throw new NexusError("WF_AUTOSAVE_FAILED", `Autosave failed: ${failure.message}`, { cause: failure });
    }
    if (this.#pending === draft) {
      this.#pending = null;
    }
    return true;
  }

  #clearTimer(): void {
    if (this.#timerActive) {
      this.#timer.clearTimeout(this.#handle);
    }
    this.#timerActive = false;
    this.#handle = null;
  }

  async #backgroundSave(): Promise<void> {
    const draft = this.#pending;
    if (draft === null) return;
    try {
      await this.#save(draft);
      if (this.#pending === draft) {
        this.#pending = null;
      }
    } catch (error) {
      const failure = toError(error);
      if (this.#onError !== undefined) {
        this.#onError(failure);
      } else {
        this.#logger.warn("Autosave failed", { error: failure.message });
      }
    }
  }
}

export function createAutoSaver(options: AutoSaverOptions): AutoSaverImpl {
  return new AutoSaverImpl(options);
}
