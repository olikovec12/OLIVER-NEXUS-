import { isNexusError, NexusError, toError, type Logger, type NexusErrorCode } from "../engine/index.ts";
import type { MessageHandler, MessageMetadata, MessageType, NexusMessage, SendMessageInput, SendResult } from "./types.ts";
import { isPlainObject } from "./validation.ts";

export interface CreateMessageInput {
  readonly senderId: string;
  readonly recipientId: string;
  readonly type: MessageType;
  readonly payload: unknown;
  readonly metadata?: MessageMetadata;
  readonly correlationId?: string;
}

export interface RequestTrackerOptions {
  readonly createMessage: (input: CreateMessageInput) => NexusMessage;
  readonly logger: Logger;
  readonly redactText: (text: string) => string;
}

interface PendingRequest {
  readonly correlationId: string;
  readonly requestMessageId: string;
  readonly requesterId: string;
  readonly responderId: string;
  readonly timeoutMs: number;
  readonly resolve: (message: NexusMessage) => void;
  readonly reject: (error: NexusError) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
  settled: boolean;
}

/**
 * Owns pending requests: correlation matching, timeout handling, cancellation,
 * response verification and cleanup. Used by `CommunicationManager`.
 */
export class RequestTracker {
  readonly #pending = new Map<string, PendingRequest>();
  readonly #createMessage: (input: CreateMessageInput) => NexusMessage;
  readonly #logger: Logger;
  readonly #redactText: (text: string) => string;

  constructor(options: RequestTrackerOptions) {
    this.#createMessage = options.createMessage;
    this.#logger = options.logger;
    this.#redactText = options.redactText;
  }

  get count(): number {
    return this.#pending.size;
  }

  has(correlationId: string): boolean {
    return this.#pending.has(correlationId);
  }

  /** Registers a pending request, starts the timeout and delivers the request to the responder handlers. */
  track(correlationId: string, request: NexusMessage, handlers: readonly MessageHandler[], timeoutMs: number): Promise<NexusMessage> {
    return new Promise<NexusMessage>((resolve, reject) => {
      const pending: PendingRequest = {
        correlationId,
        requestMessageId: request.messageId,
        requesterId: request.senderId,
        responderId: request.recipientId,
        timeoutMs,
        resolve,
        reject,
        timer: undefined,
        settled: false,
      };
      pending.timer = setTimeout(() => this.#timeoutPending(correlationId), timeoutMs);
      this.#pending.set(correlationId, pending);
      void this.#deliverRequest(request, handlers);
    });
  }

  /** Handles a response or error message sent through the public send path. */
  async acceptResponse(senderId: string, recipientId: string, input: SendMessageInput, type: "response" | "error"): Promise<SendResult> {
    const correlationId = input.correlationId;
    if (correlationId === undefined) {
      throw new NexusError("COMM_MESSAGE_INVALID", `A ${type} message requires a correlationId`, {
        details: { field: "correlationId" },
      });
    }
    const pending = this.#pending.get(correlationId);
    if (!pending) {
      throw new NexusError("COMM_RESPONSE_UNMATCHED", `No pending request matches correlationId "${correlationId}"`, {
        details: { correlationId, senderId, recipientId },
      });
    }
    if (pending.requesterId !== recipientId || pending.responderId !== senderId) {
      throw new NexusError("COMM_SPOOFING", `Participant "${senderId}" cannot answer request ${pending.requestMessageId} for "${pending.responderId}"`, {
        details: {
          correlationId,
          requestMessageId: pending.requestMessageId,
          expectedResponderId: pending.responderId,
          expectedRequesterId: pending.requesterId,
          senderId,
          recipientId,
        },
      });
    }
    const message = this.#createMessage({
      senderId,
      recipientId,
      type,
      payload: input.payload,
      metadata: { ...(input.metadata ?? {}), inReplyTo: pending.requestMessageId },
      correlationId,
    });
    this.#settle(pending);
    if (type === "response") {
      pending.resolve(message);
    } else {
      pending.reject(this.#rejectionFromPayload(message));
    }
    this.#logger.debug(`Response ${message.messageId} (${type}) ${senderId} -> ${recipientId} for ${pending.requestMessageId}`, {
      messageId: message.messageId,
      correlationId,
      requestMessageId: pending.requestMessageId,
    });
    return { message, delivered: 1, errors: [] };
  }

  /** Cancels a pending request. Returns `false` when no pending request has this correlation id. */
  cancel(correlationId: string): boolean {
    const pending = this.#pending.get(correlationId);
    if (!pending) return false;
    this.#settle(pending);
    pending.reject(new NexusError("COMM_REQUEST_CANCELLED", `Request ${pending.requestMessageId} to "${pending.responderId}" was cancelled`, {
      details: { correlationId, requestMessageId: pending.requestMessageId, requesterId: pending.requesterId, responderId: pending.responderId },
    }));
    this.#logger.debug(`Request cancelled: ${pending.requestMessageId}`, { correlationId });
    return true;
  }

  /** Rejects every pending request that involves the participant. */
  rejectForParticipant(participantId: string): void {
    for (const pending of [...this.#pending.values()]) {
      if (pending.requesterId !== participantId && pending.responderId !== participantId) continue;
      this.#settle(pending);
      pending.reject(new NexusError("COMM_PARTICIPANT_NOT_FOUND", `Participant "${participantId}" was unregistered while request ${pending.requestMessageId} was pending`, {
        details: { correlationId: pending.correlationId, participantId, requestMessageId: pending.requestMessageId },
      }));
    }
  }

  async #deliverRequest(request: NexusMessage, handlers: readonly MessageHandler[]): Promise<void> {
    const correlationId = request.correlationId;
    if (correlationId === undefined) return;
    let payload: unknown = null;
    let hasResult = false;
    try {
      for (const handler of handlers) {
        const result = await handler(request);
        if (!hasResult && result !== undefined) {
          payload = result;
          hasResult = true;
        }
      }
    } catch (cause) {
      const error = toError(cause);
      const code: string = isNexusError(cause) ? cause.code : "COMM_REQUEST_REJECTED";
      const details = isNexusError(cause) ? cause.details : undefined;
      const errorPayload = {
        code,
        message: this.#redactText(error.message),
        ...(details === undefined ? {} : { details }),
      };
      this.#logger.warn(`Request ${request.messageId} to "${request.recipientId}" failed: ${this.#redactText(error.message)}`, {
        messageId: request.messageId,
        correlationId,
        responderId: request.recipientId,
      });
      this.#deliverResponse(request.recipientId, request.senderId, "error", errorPayload, correlationId, request.messageId);
      return;
    }
    this.#deliverResponse(request.recipientId, request.senderId, "response", payload, correlationId, request.messageId);
  }

  #deliverResponse(
    responderId: string,
    requesterId: string,
    type: "response" | "error",
    payload: unknown,
    correlationId: string,
    requestMessageId: string,
  ): void {
    const pending = this.#pending.get(correlationId);
    if (!pending) {
      this.#logger.debug(`Dropping late ${type} for correlationId "${correlationId}"`, { correlationId, responderId, requesterId });
      return;
    }
    if (pending.responderId !== responderId || pending.requesterId !== requesterId) {
      this.#logger.warn(`Dropping mismatched ${type} for correlationId "${correlationId}"`, { correlationId, responderId, requesterId });
      return;
    }
    const message = this.#createMessage({
      senderId: responderId,
      recipientId: requesterId,
      type,
      payload,
      metadata: { inReplyTo: requestMessageId },
      correlationId,
    });
    this.#settle(pending);
    if (type === "response") {
      this.#logger.debug(`Response ${message.messageId} ${responderId} -> ${requesterId} for ${requestMessageId}`, {
        messageId: message.messageId,
        correlationId,
      });
      pending.resolve(message);
      return;
    }
    this.#logger.debug(`Error response ${message.messageId} ${responderId} -> ${requesterId} for ${requestMessageId}`, {
      messageId: message.messageId,
      correlationId,
    });
    pending.reject(this.#rejectionFromPayload(message));
  }

  #rejectionFromPayload(message: NexusMessage): NexusError {
    const payload = isPlainObject(message.payload) ? message.payload : undefined;
    const responderCode = typeof payload?.["code"] === "string" ? payload["code"] : "COMM_REQUEST_REJECTED";
    const rawMessage = typeof payload?.["message"] === "string" ? payload["message"] : "Request failed";
    const cause = new NexusError(responderCode as NexusErrorCode, rawMessage, { details: { correlationId: message.correlationId } });
    return new NexusError("COMM_REQUEST_REJECTED", `Request to "${message.senderId}" failed: ${rawMessage}`, {
      cause,
      details: {
        correlationId: message.correlationId,
        requestMessageId: message.metadata["inReplyTo"],
        responderId: message.senderId,
        responderCode,
      },
    });
  }

  #timeoutPending(correlationId: string): void {
    const pending = this.#pending.get(correlationId);
    if (!pending || pending.settled) return;
    this.#settle(pending);
    const error = new NexusError("COMM_REQUEST_TIMEOUT", `Request ${pending.requestMessageId} to "${pending.responderId}" timed out after ${pending.timeoutMs} ms`, {
      details: {
        correlationId,
        requestMessageId: pending.requestMessageId,
        requesterId: pending.requesterId,
        responderId: pending.responderId,
        timeoutMs: pending.timeoutMs,
      },
    });
    this.#logger.warn(`Request timed out: ${pending.requestMessageId}`, {
      correlationId,
      requesterId: pending.requesterId,
      responderId: pending.responderId,
      timeoutMs: pending.timeoutMs,
    });
    pending.reject(error);
  }

  #settle(pending: PendingRequest): void {
    pending.settled = true;
    if (pending.timer !== undefined) {
      clearTimeout(pending.timer);
      pending.timer = undefined;
    }
    this.#pending.delete(pending.correlationId);
  }
}
