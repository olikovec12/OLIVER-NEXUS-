import { NexusError, toError } from "./errors.ts";

export type EventMap = Record<string, unknown>;

export type EventListener<P> = (payload: P, event: string) => void | Promise<void>;

export type Unsubscribe = () => void;

export interface EmitResult {
  /** Number of listeners that completed without throwing. */
  readonly delivered: number;
  /** One `EVENT_LISTENER_FAILED` error per failing listener. */
  readonly errors: readonly NexusError[];
}

export type ListenerErrorHandler = (error: NexusError, event: string) => void;

export interface EventBusOptions {
  /** Called for each failing listener. Errors thrown here are ignored. */
  readonly onListenerError?: ListenerErrorHandler;
}

const EVENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;

function assertEventName(event: unknown): asserts event is string {
  if (typeof event !== "string" || !EVENT_NAME.test(event)) {
    throw new NexusError("EVENT_INVALID", `Invalid event name: ${String(event)}`);
  }
}

/**
 * In-process publish/subscribe bus. Listeners run in subscription order and
 * are awaited one after another. A failing listener never stops delivery to
 * the remaining listeners and never makes `emit` reject; failures are reported
 * through `onListenerError` and in the returned `EmitResult`.
 */
export class EventBus<E extends EventMap = EventMap> {
  readonly #listeners = new Map<string, Array<EventListener<unknown>>>();
  readonly #onListenerError: ListenerErrorHandler | undefined;

  constructor(options: EventBusOptions = {}) {
    this.#onListenerError = options.onListenerError;
  }

  on<K extends keyof E & string>(event: K, listener: EventListener<E[K]>): Unsubscribe {
    assertEventName(event);
    if (typeof listener !== "function") throw new NexusError("EVENT_INVALID", "Listener must be a function");
    const list = this.#listeners.get(event) ?? [];
    list.push(listener as EventListener<unknown>);
    this.#listeners.set(event, list);
    return () => this.off(event, listener);
  }

  once<K extends keyof E & string>(event: K, listener: EventListener<E[K]>): Unsubscribe {
    const unsubscribe = this.on(event, (payload, name) => {
      unsubscribe();
      return listener(payload, name);
    });
    return unsubscribe;
  }

  off<K extends keyof E & string>(event: K, listener: EventListener<E[K]>): void {
    const list = this.#listeners.get(event);
    if (!list) return;
    const index = list.indexOf(listener as EventListener<unknown>);
    if (index !== -1) list.splice(index, 1);
    if (list.length === 0) this.#listeners.delete(event);
  }

  /** Resolves with the first payload emitted for `event`. */
  waitFor<K extends keyof E & string>(event: K): Promise<E[K]> {
    return new Promise((resolve) => {
      this.once(event, (payload) => resolve(payload));
    });
  }

  async emit<K extends keyof E & string>(event: K, payload: E[K]): Promise<EmitResult> {
    assertEventName(event);
    const listeners = [...(this.#listeners.get(event) ?? [])];
    const errors: NexusError[] = [];
    let delivered = 0;
    for (const listener of listeners) {
      try {
        await listener(payload, event);
        delivered += 1;
      } catch (cause) {
        const error = new NexusError("EVENT_LISTENER_FAILED", `Listener for "${event}" failed: ${toError(cause).message}`, {
          cause,
          details: { event },
        });
        errors.push(error);
        try {
          this.#onListenerError?.(error, event);
        } catch {
          // The error handler is a reporting hook; it must not interrupt delivery.
        }
      }
    }
    return { delivered, errors };
  }

  listenerCount(event?: keyof E & string): number {
    if (event !== undefined) return this.#listeners.get(event)?.length ?? 0;
    let total = 0;
    for (const list of this.#listeners.values()) total += list.length;
    return total;
  }

  clear(event?: keyof E & string): void {
    if (event === undefined) this.#listeners.clear();
    else this.#listeners.delete(event);
  }
}
