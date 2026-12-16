import { randomUUID } from "node:crypto";
import { createRedactor, Logger, NexusError, toError, type Redactor } from "../engine/index.ts";
import { ChannelManager, type ChannelInfo } from "./channels.ts";
import { assertOutgoingPermission, normalizeRegistration, type ParticipantRecord } from "./participants.ts";
import { RequestTracker, type CreateMessageInput } from "./request-tracker.ts";
import type {
  BroadcastInput,
  CommunicationHandle,
  CommunicationPermissions,
  MessageHandler,
  MessageMetadata,
  MessageType,
  NexusMessage,
  ParticipantInfo,
  ParticipantRegistration,
  RequestInput,
  RequestOptions,
  SendMessageInput,
  SendResult,
} from "./types.ts";
import {
  assertBroadcastInput,
  assertChannelName,
  assertMessageStructure,
  assertRequestInput,
  assertSendInput,
  assertTimeoutMs,
  isPlainObject,
  isValidParticipantId,
} from "./validation.ts";

export interface CommunicationManagerOptions {
  /** Logger used for communication events. Defaults to a new `"communication"` logger. */
  readonly logger?: Logger;
  /** Redactor applied to every payload and metadata before delivery. Defaults to `createRedactor()`. */
  readonly redactor?: Redactor;
  /** Default request timeout in milliseconds. Default 30 000 ms. */
  readonly requestTimeoutMs?: number;
  readonly clock?: () => Date;
  readonly generateId?: () => string;
  /** Channel manager to use. Defaults to a new manager that logs subscriber failures. */
  readonly channels?: ChannelManager;
  /** Called for each failing message handler. Errors thrown here are ignored. */
  readonly onHandlerError?: (error: NexusError, message: NexusMessage) => void;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Routes messages between registered participants, matches requests with
 * responses and delivers channel broadcasts. Sender identity is always taken
 * from the caller argument, never from message input. Every payload and
 * metadata object is redacted before delivery, and all errors are `NexusError`
 * instances with `COMM_*` codes.
 */
export class CommunicationManager {
  readonly #logger: Logger;
  readonly #redactor: Redactor;
  readonly #clock: () => Date;
  readonly #generateId: () => string;
  readonly #defaultTimeoutMs: number;
  readonly #participants = new Map<string, ParticipantRecord>();
  readonly #tracker: RequestTracker;
  readonly #onHandlerError: ((error: NexusError, message: NexusMessage) => void) | undefined;
  readonly channels: ChannelManager;

  constructor(options: CommunicationManagerOptions = {}) {
    if (!isPlainObject(options)) {
      throw new NexusError("COMM_INVALID_OPTION", "CommunicationManager options must be an object");
    }
    const timeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    assertTimeoutMs(timeoutMs, "requestTimeoutMs");
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("COMM_INVALID_OPTION", "logger must be a Logger instance");
    }
    if (options.redactor !== undefined && typeof (options.redactor as unknown) !== "function") {
      throw new NexusError("COMM_INVALID_OPTION", "redactor must be a function");
    }
    if (options.clock !== undefined && typeof (options.clock as unknown) !== "function") {
      throw new NexusError("COMM_INVALID_OPTION", "clock must be a function");
    }
    if (options.generateId !== undefined && typeof (options.generateId as unknown) !== "function") {
      throw new NexusError("COMM_INVALID_OPTION", "generateId must be a function");
    }
    if (options.onHandlerError !== undefined && typeof (options.onHandlerError as unknown) !== "function") {
      throw new NexusError("COMM_INVALID_OPTION", "onHandlerError must be a function");
    }
    if (options.channels !== undefined && !(options.channels instanceof ChannelManager)) {
      throw new NexusError("COMM_INVALID_OPTION", "channels must be a ChannelManager instance");
    }
    this.#logger = options.logger ?? new Logger({ scope: "communication" });
    this.#redactor = (options.redactor as Redactor | undefined) ?? createRedactor();
    this.#clock = (options.clock as (() => Date) | undefined) ?? (() => new Date());
    this.#generateId = (options.generateId as (() => string) | undefined) ?? (() => randomUUID());
    this.#defaultTimeoutMs = timeoutMs;
    this.#onHandlerError = options.onHandlerError as CommunicationManagerOptions["onHandlerError"];
    this.channels = options.channels ?? new ChannelManager({
      redactor: this.#redactor,
      onSubscriberError: (error, channel, subscriberId) => {
        this.#logger.error(`Channel subscriber failed: ${subscriberId} on "${channel}"`, { error, channel, subscriberId });
      },
    });
    this.#tracker = new RequestTracker({
      createMessage: (input) => this.#createMessage(input),
      logger: this.#logger,
      redactText: (text) => this.#redactText(text),
    });
  }

  get pendingRequestCount(): number {
    return this.#tracker.count;
  }

  // ---------------------------------------------------------------- participants

  registerParticipant(registration: ParticipantRegistration | string): CommunicationHandle {
    const normalized = normalizeRegistration(registration);
    if (this.#participants.has(normalized.id)) {
      throw new NexusError("COMM_PARTICIPANT_DUPLICATE", `Participant "${normalized.id}" is already registered`, {
        details: { participantId: normalized.id },
      });
    }
    this.#participants.set(normalized.id, normalized);
    this.#logger.info(`Participant registered: ${normalized.id}`);
    return this.#handleFor(normalized.id);
  }

  unregisterParticipant(id: string): void {
    const participant = this.#getRegistered(id);
    this.#participants.delete(participant.id);
    this.channels.removeSubscriber(participant.id);
    this.#tracker.rejectForParticipant(participant.id);
    this.#logger.info(`Participant unregistered: ${participant.id}`);
  }

  hasParticipant(id: string): boolean {
    return typeof id === "string" && this.#participants.has(id);
  }

  listParticipants(): string[] {
    return [...this.#participants.keys()];
  }

  getParticipant(id: string): ParticipantInfo | undefined {
    const record = this.#participants.get(id);
    if (!record) return undefined;
    return { id: record.id, permissions: record.permissions };
  }

  /** Returns a participant-bound handle. The handle always sends as `participantId`. */
  handle(participantId: string): CommunicationHandle {
    const participant = this.#getRegistered(participantId);
    return this.#handleFor(participant.id);
  }

  /** Adds a message handler to a registered participant. */
  onMessage(participantId: string, handler: MessageHandler): () => void {
    const participant = this.#getRegistered(participantId);
    if (typeof handler !== "function") {
      throw new NexusError("COMM_MESSAGE_INVALID", "Message handler must be a function", { details: { participantId } });
    }
    participant.handlers.push(handler);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = participant.handlers.indexOf(handler);
      if (index !== -1) participant.handlers.splice(index, 1);
    };
  }

  // ---------------------------------------------------------------- direct messages

  async send(senderId: string, input: SendMessageInput): Promise<SendResult> {
    const sender = this.#requireSender(senderId);
    assertSendInput(input, sender.id);
    const type: MessageType = input.type ?? "event";
    if (type === "response" || type === "error") {
      const recipient = this.#requireRecipient(input.recipientId);
      return this.#tracker.acceptResponse(sender.id, recipient.id, input, type);
    }
    const recipient = this.#requireRecipient(input.recipientId);
    assertOutgoingPermission(sender, type, { recipientId: recipient.id });
    const message = this.#createMessage({
      senderId: sender.id,
      recipientId: recipient.id,
      type,
      payload: input.payload,
      metadata: input.metadata,
      correlationId: input.correlationId,
    });
    return this.#deliverToParticipant(recipient, message);
  }

  async #deliverToParticipant(recipient: ParticipantRecord, message: NexusMessage): Promise<SendResult> {
    const handlers = [...recipient.handlers];
    if (handlers.length === 0) {
      throw new NexusError("COMM_NO_HANDLER", `Participant "${recipient.id}" has no message handler`, {
        details: { recipientId: recipient.id, messageId: message.messageId },
      });
    }
    const errors: NexusError[] = [];
    let delivered = 0;
    for (const handler of handlers) {
      try {
        await handler(message);
        delivered += 1;
      } catch (cause) {
        const error = this.#deliveryError(cause, message, `Handler for participant "${recipient.id}" failed`);
        errors.push(error);
        this.#reportHandlerError(error, message);
      }
    }
    this.#logger.debug(`Message ${message.messageId} (${message.type}) ${message.senderId} -> ${recipient.id}`, {
      messageId: message.messageId,
      type: message.type,
      senderId: message.senderId,
      recipientId: recipient.id,
      correlationId: message.correlationId,
      delivered,
      failed: errors.length,
    });
    return { message, delivered, errors };
  }

  // ---------------------------------------------------------------- request / response

  async request<TResponse = unknown>(senderId: string, input: RequestInput, options: RequestOptions = {}): Promise<NexusMessage<TResponse>> {
    const sender = this.#requireSender(senderId);
    assertRequestInput(input, sender.id);
    if (!isPlainObject(options)) {
      throw new NexusError("COMM_INVALID_OPTION", "Request options must be an object");
    }
    const timeoutMs = options.timeoutMs ?? this.#defaultTimeoutMs;
    assertTimeoutMs(timeoutMs, "timeoutMs");
    const recipient = this.#requireRecipient(input.recipientId);
    assertOutgoingPermission(sender, "request", { recipientId: recipient.id });
    if (recipient.handlers.length === 0) {
      throw new NexusError("COMM_NO_HANDLER", `Participant "${recipient.id}" has no message handler`, {
        details: { recipientId: recipient.id },
      });
    }
    const correlationId = input.correlationId ?? this.#generateId();
    if (this.#tracker.has(correlationId)) {
      throw new NexusError("COMM_CORRELATION_CONFLICT", `correlationId "${correlationId}" already has a pending request`, {
        details: { correlationId },
      });
    }
    const request = this.#createMessage({
      senderId: sender.id,
      recipientId: recipient.id,
      type: "request",
      payload: input.payload,
      metadata: input.metadata,
      correlationId,
    });
    this.#logger.debug(`Request ${request.messageId} ${sender.id} -> ${recipient.id}`, {
      messageId: request.messageId,
      correlationId,
      timeoutMs,
    });
    const response = await this.#tracker.track(correlationId, request, [...recipient.handlers], timeoutMs);
    return response as NexusMessage<TResponse>;
  }

  /** Cancels a pending request. Returns `false` when no pending request has this correlation id. */
  cancelRequest(correlationId: string): boolean {
    if (typeof correlationId !== "string" || correlationId.length === 0) {
      throw new NexusError("COMM_MESSAGE_INVALID", "correlationId must be a non-empty string", { details: { field: "correlationId" } });
    }
    return this.#tracker.cancel(correlationId);
  }

  // ---------------------------------------------------------------- channels

  createChannel(name: string, creatorId?: string): ChannelInfo {
    if (creatorId !== undefined) this.#getRegistered(creatorId);
    const info = this.channels.createChannel(name, creatorId === undefined ? {} : { ownerId: creatorId });
    this.#logger.info(`Channel created: ${info.name}`);
    return info;
  }

  deleteChannel(name: string, requesterId?: string): void {
    assertChannelName(name);
    const channel = this.channels.getChannel(name);
    if (!channel) {
      throw new NexusError("COMM_CHANNEL_NOT_FOUND", `Channel "${name}" does not exist`, { details: { channel: name } });
    }
    if (requesterId !== undefined) {
      this.#getRegistered(requesterId);
      if (channel.ownerId !== undefined && channel.ownerId !== requesterId) {
        throw new NexusError("COMM_UNAUTHORIZED", `Participant "${requesterId}" is not the owner of channel "${name}"`, {
          details: { participantId: requesterId, channel: name, ownerId: channel.ownerId },
        });
      }
    }
    this.channels.deleteChannel(name);
    this.#logger.info(`Channel deleted: ${name}`);
  }

  hasChannel(name: string): boolean {
    return this.channels.hasChannel(name);
  }

  getChannel(name: string): ChannelInfo | undefined {
    return this.channels.getChannel(name);
  }

  listChannels(): ChannelInfo[] {
    return this.channels.listChannels();
  }

  subscribe(participantId: string, channel: string, handler: MessageHandler): () => void {
    const participant = this.#getRegistered(participantId);
    assertChannelName(channel);
    const allowed = participant.permissions.allowedChannels;
    if (allowed !== undefined && !allowed.includes(channel)) {
      throw new NexusError("COMM_UNAUTHORIZED", `Participant "${participant.id}" is not allowed to subscribe to channel "${channel}"`, {
        details: { participantId: participant.id, channel, allowedChannels: allowed },
      });
    }
    const unsubscribe = this.channels.subscribe(channel, participant.id, handler);
    this.#logger.debug(`Participant ${participant.id} subscribed to channel ${channel}`);
    return unsubscribe;
  }

  unsubscribe(participantId: string, channel: string, handler?: MessageHandler): boolean {
    const participant = this.#getRegistered(participantId);
    const removed = this.channels.unsubscribe(channel, participant.id, handler);
    if (removed) this.#logger.debug(`Participant ${participant.id} unsubscribed from channel ${channel}`);
    return removed;
  }

  async broadcast(senderId: string, channel: string, input: BroadcastInput): Promise<SendResult> {
    const sender = this.#requireSender(senderId);
    assertBroadcastInput(input, sender.id);
    assertChannelName(channel);
    if (!this.channels.hasChannel(channel)) {
      throw new NexusError("COMM_CHANNEL_NOT_FOUND", `Channel "${channel}" does not exist`, { details: { channel } });
    }
    assertOutgoingPermission(sender, "event", { channel });
    const message = this.#createMessage({
      senderId: sender.id,
      recipientId: channel,
      type: "event",
      payload: input.payload,
      metadata: { ...(input.metadata ?? {}), channel, broadcast: true },
      correlationId: input.correlationId,
    });
    const result = await this.channels.broadcast(channel, message);
    for (const error of result.errors) this.#reportHandlerError(error, message);
    this.#logger.debug(`Broadcast ${message.messageId} ${sender.id} -> #${channel}`, {
      messageId: message.messageId,
      senderId: sender.id,
      channel,
      delivered: result.delivered,
      failed: result.errors.length,
    });
    return { message, delivered: result.delivered, errors: result.errors };
  }

  // ---------------------------------------------------------------- internals

  #handleFor(id: string): CommunicationHandle {
    return {
      id,
      send: <T = unknown>(input: SendMessageInput<T>) => this.send(id, input as SendMessageInput),
      request: <TResponse = unknown>(input: RequestInput, options?: RequestOptions) => this.request<TResponse>(id, input, options),
      broadcast: <T = unknown>(channel: string, input: BroadcastInput<T>) => this.broadcast(id, channel, input as BroadcastInput),
      onMessage: (handler: MessageHandler) => this.onMessage(id, handler),
      subscribe: (channel: string, handler: MessageHandler) => this.subscribe(id, channel, handler),
      unsubscribe: (channel: string, handler?: MessageHandler) => this.unsubscribe(id, channel, handler),
    };
  }

  #requireSender(senderId: string): ParticipantRecord {
    if (!isValidParticipantId(senderId)) {
      throw new NexusError("COMM_MESSAGE_INVALID", `Invalid sender id: ${String(senderId)}`, { details: { field: "senderId" } });
    }
    const record = this.#participants.get(senderId);
    if (!record) {
      throw new NexusError("COMM_SENDER_UNKNOWN", `Sender "${senderId}" is not registered`, { details: { senderId } });
    }
    return record;
  }

  #requireRecipient(recipientId: string): ParticipantRecord {
    if (!isValidParticipantId(recipientId)) {
      throw new NexusError("COMM_MESSAGE_INVALID", `Invalid recipient id: ${String(recipientId)}`, { details: { field: "recipientId" } });
    }
    const record = this.#participants.get(recipientId);
    if (!record) {
      throw new NexusError("COMM_RECIPIENT_UNKNOWN", `Recipient "${recipientId}" is not registered`, { details: { recipientId } });
    }
    return record;
  }

  #getRegistered(id: string): ParticipantRecord {
    if (!isValidParticipantId(id)) {
      throw new NexusError("COMM_PARTICIPANT_INVALID", `Invalid participant id: ${String(id)}`, { details: { field: "participantId" } });
    }
    const record = this.#participants.get(id);
    if (!record) {
      throw new NexusError("COMM_PARTICIPANT_NOT_FOUND", `Participant "${id}" is not registered`, { details: { participantId: id } });
    }
    return record;
  }

  #createMessage(input: CreateMessageInput): NexusMessage {
    const metadata = this.#redactor(input.metadata ?? {}) as MessageMetadata;
    const message: NexusMessage = {
      messageId: this.#generateId(),
      senderId: input.senderId,
      recipientId: input.recipientId,
      type: input.type,
      payload: this.#redactor(input.payload),
      timestamp: this.#clock().toISOString(),
      metadata: Object.freeze({ ...metadata }),
      ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
    };
    assertMessageStructure(message);
    return Object.freeze(message);
  }

  #redactText(text: string): string {
    return String(this.#redactor(text));
  }

  #deliveryError(cause: unknown, message: NexusMessage, prefix: string): NexusError {
    const detail = this.#redactText(toError(cause).message);
    return new NexusError("COMM_DELIVERY_FAILED", `${prefix}: ${detail}`, {
      cause,
      details: {
        messageId: message.messageId,
        type: message.type,
        senderId: message.senderId,
        recipientId: message.recipientId,
      },
    });
  }

  #reportHandlerError(error: NexusError, message: NexusMessage): void {
    this.#logger.error(`Message handler failed for ${message.messageId}`, {
      error,
      messageId: message.messageId,
      type: message.type,
      senderId: message.senderId,
      recipientId: message.recipientId,
    });
    try {
      this.#onHandlerError?.(error, message);
    } catch {
      // The error hook is a reporting callback; it must not interrupt delivery.
    }
  }
}

export function createCommunicationManager(options: CommunicationManagerOptions = {}): CommunicationManager {
  return new CommunicationManager(options);
}
