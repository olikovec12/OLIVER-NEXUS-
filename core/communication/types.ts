import type { NexusError } from "../engine/index.ts";

/** Protocol-level message kinds. Every message uses exactly one of these types. */
export const MESSAGE_TYPES = ["event", "request", "response", "error"] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export type MessageMetadata = Readonly<Record<string, unknown>>;

/** Receives a delivered message. For requests, the first non-undefined return value is sent back as the response. */
export type MessageHandler<T = unknown> = (message: NexusMessage<T>) => unknown;

export type Unsubscribe = () => void;

/**
 * Unified message format used for every message that travels through the
 * communication system. `messageId`, `senderId` and `timestamp` are always
 * assigned by the Communication Manager, never by the sender.
 */
export interface NexusMessage<T = unknown> {
  readonly messageId: string;
  readonly senderId: string;
  readonly recipientId: string;
  readonly type: MessageType;
  readonly payload: T;
  readonly timestamp: string;
  readonly metadata: MessageMetadata;
  readonly correlationId?: string;
}

/** Input for `send()`. The sender id is supplied separately and is never taken from this object. */
export interface SendMessageInput<T = unknown> {
  /** Defaults to `"event"`. Use `request()` to send a request. */
  readonly type?: "event" | "response" | "error";
  readonly recipientId: string;
  readonly payload: T;
  readonly metadata?: MessageMetadata;
  readonly correlationId?: string;
}

/** Input for `request()`. The message type is always `"request"`. */
export interface RequestInput<T = unknown> {
  readonly recipientId: string;
  readonly payload: T;
  readonly metadata?: MessageMetadata;
  readonly correlationId?: string;
}

/** Input for `broadcast()`. The channel is supplied separately. */
export interface BroadcastInput<T = unknown> {
  readonly payload: T;
  readonly metadata?: MessageMetadata;
  readonly correlationId?: string;
}

export interface RequestOptions {
  /** Maximum time to wait for a response. Defaults to the manager's `requestTimeoutMs`. */
  readonly timeoutMs?: number;
}

/** Outgoing communication rules for one participant. An omitted field means "no restriction". */
export interface CommunicationPermissions {
  /** Participant ids this participant may send messages or requests to. */
  readonly allowedRecipients?: readonly string[];
  /** Message types this participant may send. */
  readonly allowedTypes?: readonly MessageType[];
  /** Set to `false` to forbid channel broadcasts. Defaults to `true`. */
  readonly allowBroadcast?: boolean;
  /** Channels this participant may subscribe to and broadcast on. */
  readonly allowedChannels?: readonly string[];
}

export interface ParticipantRegistration {
  readonly id: string;
  readonly permissions?: CommunicationPermissions;
  /** Convenience shortcut for a single handler. */
  readonly handler?: MessageHandler;
  /** Additional handlers. All handlers of a participant receive every direct message. */
  readonly handlers?: readonly MessageHandler[];
}

export interface ParticipantInfo {
  readonly id: string;
  readonly permissions: Readonly<CommunicationPermissions>;
}

export interface SendResult {
  readonly message: NexusMessage;
  /** Number of handlers that completed without an error. */
  readonly delivered: number;
  /** One `COMM_DELIVERY_FAILED` error per failing handler. */
  readonly errors: readonly NexusError[];
}

/** Participant-bound view of the Communication Manager. Sender identity is fixed to `id`. */
export interface CommunicationHandle {
  readonly id: string;
  send<T = unknown>(input: SendMessageInput<T>): Promise<SendResult>;
  request<TResponse = unknown>(input: RequestInput, options?: RequestOptions): Promise<NexusMessage<TResponse>>;
  broadcast<T = unknown>(channel: string, input: BroadcastInput<T>): Promise<SendResult>;
  onMessage(handler: MessageHandler): Unsubscribe;
  subscribe(channel: string, handler: MessageHandler): Unsubscribe;
  unsubscribe(channel: string, handler?: MessageHandler): boolean;
}

/** Payload of an error response (`type: "error"`). */
export interface ErrorResponsePayload {
  readonly code: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}
