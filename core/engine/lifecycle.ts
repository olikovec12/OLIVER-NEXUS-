import { NexusError } from "./errors.ts";

export const CORE_STATES = ["created", "starting", "running", "stopping", "stopped", "failed"] as const;
export type CoreState = (typeof CORE_STATES)[number];

const TRANSITIONS: Readonly<Record<CoreState, readonly CoreState[]>> = {
  created: ["starting"],
  starting: ["running", "failed"],
  running: ["stopping"],
  stopping: ["stopped", "failed"],
  stopped: ["starting"],
  failed: ["starting"],
};

export interface StateTransition {
  readonly from: CoreState;
  readonly to: CoreState;
}

export type TransitionListener = (transition: StateTransition) => void;

/** Finite state machine for the core. Invalid transitions throw `CORE_INVALID_STATE`. */
export class Lifecycle {
  #state: CoreState = "created";
  readonly #listeners = new Set<TransitionListener>();

  get state(): CoreState {
    return this.#state;
  }

  canTransition(to: CoreState): boolean {
    return TRANSITIONS[this.#state].includes(to);
  }

  transition(to: CoreState): StateTransition {
    if (!this.canTransition(to)) {
      throw new NexusError("CORE_INVALID_STATE", `Cannot change core state from "${this.#state}" to "${to}"`, {
        details: { from: this.#state, to },
      });
    }
    const change = { from: this.#state, to };
    this.#state = to;
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch {
        // Observers cannot veto or break a transition.
      }
    }
    return change;
  }

  assertState(allowed: readonly CoreState[], action: string): void {
    if (!allowed.includes(this.#state)) {
      throw new NexusError("CORE_INVALID_STATE", `Cannot ${action} while core is "${this.#state}"`, {
        details: { state: this.#state, allowed },
      });
    }
  }

  onTransition(listener: TransitionListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
