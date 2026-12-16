import { createRedactor, NexusError, toError, type Redactor } from "../engine/index.ts";
import type { MessageHandler, NexusMessage, Unsubscribe } from "./types.ts";
import {
  assertChannelName,
  assertMessageStructure,
  assertParticipantId,
  isPlainObject,
  isValidChannelName,
} from "./validation.ts";

export interface ChannelOptions {
  readonly description?: string;
  readonly ownerId?: string;
}

export interface ChannelInfo {
  readonly name: string;
  readonly description?: string;
  readonly ownerId?: string;
  /** Ids of subscribed participants, once per participant. */
  readonly subscribers: readonly string[];
}

export interface ChannelBroadcastResult {
  readonly delivered: number;
  readonly errors: readonly NexusError[];
}

export interface ChannelManagerOptions {
  /** Called for each failing subscriber handler. Errors thrown here are ignored. */
  readonly onSubscriberError?: (error: NexusError, channel: string, subscriberId: string) => void;
  /** Redactor applied to handler error messages. Defaults to `createRedactor()`. */
  readonly redactor?: Redactor;
}

interface ChannelRecord {
  readonly name: string;
  readonly description: string | undefined;
  readonly ownerId: string | undefined;
  readonly subscribers: Map<string, MessageHandler[]>;
}

/**
 * Named broadcast channels. A channel holds any number of subscribers, and a
 * subscriber may register more than one handler. A failing handler never stops
 * delivery to the other handlers.
 */
export class ChannelManager {
  readonly #channels = new Map<string, ChannelRecord>();
  readonly #onSubscriberError: ChannelManagerOptions["onSubscriberError"];
  readonly #redactor: Redactor;

  constructor(options: ChannelManagerOptions = {}) {
    if (!isPlainObject(options)) {
      throw new NexusError("COMM_INVALID_OPTION", "ChannelManager options must be an object");
    }
    if (options.onSubscriberError !== undefined && typeof (options.onSubscriberError as unknown) !== "function") {
      throw new NexusError("COMM_INVALID_OPTION", "onSubscriberError must be a function");
    }
    if (options.redactor !== undefined && typeof (options.redactor as unknown) !== "function") {
      throw new NexusError("COMM_INVALID_OPTION", "redactor must be a function");
    }
    this.#onSubscriberError = options.onSubscriberError as ChannelManagerOptions["onSubscriberError"];
    this.#redactor = (options.redactor as Redactor | undefined) ?? createRedactor();
  }

  createChannel(name: string, options: ChannelOptions = {}): ChannelInfo {
    assertChannelName(name);
    if (!isPlainObject(options)) {
      throw new NexusError("COMM_CHANNEL_INVALID", "Channel options must be an object", { details: { channel: name } });
    }
    for (const key of Object.keys(options)) {
      if (key !== "description" && key !== "ownerId") {
        throw new NexusError("COMM_CHANNEL_INVALID", `Unknown channel option "${key}"`, { details: { channel: name, key } });
      }
    }
    if (options.description !== undefined && typeof options.description !== "string") {
      throw new NexusError("COMM_CHANNEL_INVALID", "Channel description must be a string", { details: { channel: name } });
    }
    if (options.ownerId !== undefined) assertParticipantId(options.ownerId, "channel owner id");
    if (this.#channels.has(name)) {
      throw new NexusError("COMM_CHANNEL_DUPLICATE", `Channel "${name}" already exists`, { details: { channel: name } });
    }
    this.#channels.set(name, {
      name,
      description: options.description,
      ownerId: options.ownerId,
      subscribers: new Map(),
    });
    return this.#info(name);
  }

  deleteChannel(name: string): void {
    const record = this.#require(name);
    this.#channels.delete(record.name);
  }

  hasChannel(name: string): boolean {
    return typeof name === "string" && this.#channels.has(name);
  }

  getChannel(name: string): ChannelInfo | undefined {
    if (!isValidChannelName(name) || !this.#channels.has(name)) return undefined;
    return this.#info(name);
  }

  listChannels(): ChannelInfo[] {
    return [...this.#channels.keys()].map((name) => this.#info(name));
  }

  subscribe(channel: string, subscriberId: string, handler: MessageHandler): Unsubscribe {
    const record = this.#require(channel);
    assertParticipantId(subscriberId, "subscriber id");
    if (typeof handler !== "function") {
      throw new NexusError("COMM_CHANNEL_INVALID", "Subscriber handler must be a function", { details: { channel: record.name } });
    }
    const handlers = record.subscribers.get(subscriberId) ?? [];
    handlers.push(handler);
    record.subscribers.set(subscriberId, handlers);
    return () => {
      const current = this.#channels.get(record.name);
      if (current) this.#removeHandler(current, subscriberId, handler);
    };
  }

  /**
   * Removes one handler, or every handler of the subscriber when `handler` is
   * omitted. Returns `true` when something was removed.
   */
  unsubscribe(channel: string, subscriberId: string, handler?: MessageHandler): boolean {
    const record = this.#require(channel);
    assertParticipantId(subscriberId, "subscriber id");
    if (handler !== undefined && typeof handler !== "function") {
      throw new NexusError("COMM_CHANNEL_INVALID", "Subscriber handler must be a function", { details: { channel: record.name } });
    }
    return this.#removeHandler(record, subscriberId, handler);
  }

  #removeHandler(record: ChannelRecord, subscriberId: string, handler: MessageHandler | undefined): boolean {
    const handlers = record.subscribers.get(subscriberId);
    if (!handlers) return false;
    if (handler === undefined) {
      record.subscribers.delete(subscriberId);
      return true;
    }
    const index = handlers.indexOf(handler);
    if (index === -1) return false;
    handlers.splice(index, 1);
    if (handlers.length === 0) record.subscribers.delete(subscriberId);
    return true;
  }

  /** Removes a subscriber from every channel. Returns the number of subscriptions removed. */
  removeSubscriber(subscriberId: string): number {
    if (typeof subscriberId !== "string") return 0;
    let removed = 0;
    for (const record of this.#channels.values()) {
      if (record.subscribers.delete(subscriberId)) removed += 1;
    }
    return removed;
  }

  subscriberCount(channel: string): number {
    return this.#require(channel).subscribers.size;
  }

  subscribers(channel: string): string[] {
    return [...this.#require(channel).subscribers.keys()];
  }

  /** Delivers a message to every subscribed handler. A failing handler is reported, never thrown. */
  async broadcast(channel: string, message: NexusMessage): Promise<ChannelBroadcastResult> {
    const record = this.#require(channel);
    assertMessageStructure(message);
    const snapshot: Array<readonly [string, MessageHandler[]]> = [...record.subscribers.entries()].map(
      ([subscriberId, handlers]) => [subscriberId, [...handlers]] as const,
    );
    const errors: NexusError[] = [];
    let delivered = 0;
    for (const [subscriberId, handlers] of snapshot) {
      for (const handler of handlers) {
        try {
          await handler(message);
          delivered += 1;
        } catch (cause) {
          const detail = String(this.#redactor(toError(cause).message));
          const error = new NexusError("COMM_DELIVERY_FAILED", `Channel subscriber "${subscriberId}" failed for "${record.name}": ${detail}`, {
            cause,
            details: { channel: record.name, subscriberId, messageId: message.messageId, type: message.type },
          });
          errors.push(error);
          try {
            this.#onSubscriberError?.(error, record.name, subscriberId);
          } catch {
            // The error hook is a reporting callback; it must not interrupt delivery.
          }
        }
      }
    }
    return { delivered, errors };
  }

  clear(): void {
    this.#channels.clear();
  }

  #require(name: string): ChannelRecord {
    assertChannelName(name);
    const record = this.#channels.get(name);
    if (!record) {
      throw new NexusError("COMM_CHANNEL_NOT_FOUND", `Channel "${name}" does not exist`, { details: { channel: name } });
    }
    return record;
  }

  #info(name: string): ChannelInfo {
    const record = this.#channels.get(name) as ChannelRecord;
    const subscribers = [...record.subscribers.keys()];
    return {
      name: record.name,
      ...(record.description === undefined ? {} : { description: record.description }),
      ...(record.ownerId === undefined ? {} : { ownerId: record.ownerId }),
      subscribers,
    };
  }
}
