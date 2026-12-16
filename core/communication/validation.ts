import { MODULE_ID_PATTERN, NexusError } from "../engine/index.ts";
import {
  MESSAGE_TYPES,
  type BroadcastInput,
  type CommunicationPermissions,
  type MessageMetadata,
  type MessageType,
  type NexusMessage,
  type RequestInput,
  type SendMessageInput,
} from "./types.ts";

/** Channel names are lower case, optionally dotted or separated by `-`, `_` or `.`. */
export const CHANNEL_NAME_PATTERN = /^[a-z][a-z0-9._-]*$/;
/** Entity ids used in the `recipientId` field (participants and channels). */
export const ENTITY_ID_PATTERN = /^[a-z][a-z0-9._-]*$/;
/** Message ids and correlation ids. */
export const MESSAGE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;

const PERMISSION_KEYS = ["allowedRecipients", "allowedTypes", "allowBroadcast", "allowedChannels"] as const;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

export function isValidParticipantId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && MODULE_ID_PATTERN.test(value);
}

export function isValidChannelName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && CHANNEL_NAME_PATTERN.test(value);
}

export function isValidMessageType(value: unknown): value is MessageType {
  return typeof value === "string" && (MESSAGE_TYPES as readonly string[]).includes(value);
}

export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256 && MESSAGE_ID_PATTERN.test(value);
}

function invalidMessage(message: string, details: Readonly<Record<string, unknown>>): NexusError {
  return new NexusError("COMM_MESSAGE_INVALID", message, { details });
}

export function assertParticipantId(value: unknown, field = "participant id"): asserts value is string {
  if (!isValidParticipantId(value)) {
    throw new NexusError("COMM_PARTICIPANT_INVALID", `Invalid ${field}: ${String(value)}`, { details: { field } });
  }
}

export function assertChannelName(value: unknown): asserts value is string {
  if (!isValidChannelName(value)) {
    throw new NexusError("COMM_CHANNEL_INVALID", `Invalid channel name: ${String(value)}`, { details: { channel: value } });
  }
}

export function assertMessageType(value: unknown): asserts value is MessageType {
  if (!isValidMessageType(value)) {
    throw invalidMessage(`Invalid message type: ${String(value)}`, { field: "type", value });
  }
}

function assertPayloadValue(value: unknown): void {
  if (value === undefined || typeof value === "function" || typeof value === "symbol") {
    throw invalidMessage("Message payload must be a defined, serializable value", { field: "payload" });
  }
}

function assertMetadata(value: unknown): asserts value is MessageMetadata {
  if (!isPlainObject(value)) {
    throw invalidMessage("Message metadata must be a plain object", { field: "metadata" });
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key.length === 0 || typeof entry === "function" || typeof entry === "symbol") {
      throw invalidMessage(`Invalid metadata entry "${key}"`, { field: "metadata", key });
    }
  }
}

function assertOptionalMetadata(value: unknown): void {
  if (value !== undefined) assertMetadata(value);
}

function assertOptionalCorrelationId(value: unknown): void {
  if (value !== undefined && !isValidCorrelationId(value)) {
    throw invalidMessage("correlationId must be a non-empty identifier string", { field: "correlationId" });
  }
}

function assertNoSpoofedSender(value: Record<string, unknown>, authenticatedSenderId: string): void {
  if ("senderId" in value && value["senderId"] !== authenticatedSenderId) {
    throw new NexusError("COMM_SPOOFING", `Message claims sender "${String(value["senderId"])}" but the authenticated sender is "${authenticatedSenderId}"`, {
      details: { authenticatedSenderId, claimedSenderId: value["senderId"] },
    });
  }
}

/** Validates the unified message structure. Throws `COMM_MESSAGE_INVALID` for missing or malformed fields. */
export function assertMessageStructure(value: unknown): asserts value is NexusMessage {
  if (!isPlainObject(value)) {
    throw invalidMessage("Message must be an object", {});
  }
  const message = value;
  const messageId = message["messageId"];
  if (typeof messageId !== "string" || messageId.length > 256 || !MESSAGE_ID_PATTERN.test(messageId)) {
    throw invalidMessage("Message messageId is missing or invalid", { field: "messageId" });
  }
  const senderId = message["senderId"];
  if (!isValidParticipantId(senderId)) {
    throw invalidMessage("Message senderId is missing or invalid", { field: "senderId" });
  }
  const recipientId = message["recipientId"];
  if (typeof recipientId !== "string" || recipientId.length > 128 || !ENTITY_ID_PATTERN.test(recipientId)) {
    throw invalidMessage("Message recipientId is missing or invalid", { field: "recipientId" });
  }
  const type = message["type"];
  if (!isValidMessageType(type)) {
    throw invalidMessage("Message type is missing or invalid", { field: "type", value: type });
  }
  if (!("payload" in message)) {
    throw invalidMessage("Message payload is missing", { field: "payload" });
  }
  assertPayloadValue(message["payload"]);
  const timestamp = message["timestamp"];
  if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp))) {
    throw invalidMessage("Message timestamp is missing or invalid", { field: "timestamp" });
  }
  if (!isPlainObject(message["metadata"])) {
    throw invalidMessage("Message metadata is missing or invalid", { field: "metadata" });
  }
  assertOptionalCorrelationId(message["correlationId"]);
}

/** Validates and returns a message. */
export function validateMessage(value: unknown): NexusMessage {
  assertMessageStructure(value);
  return value;
}

/** Validates the input of `send()`, including the anti-spoofing check against the authenticated sender. */
export function assertSendInput(value: unknown, authenticatedSenderId: string): asserts value is SendMessageInput {
  if (!isPlainObject(value)) {
    throw invalidMessage("Message input must be an object", {});
  }
  assertNoSpoofedSender(value, authenticatedSenderId);
  const type = value["type"];
  if (type !== undefined) {
    if (!isValidMessageType(type)) {
      throw invalidMessage(`Invalid message type: ${String(type)}`, { field: "type", value: type });
    }
    if (type === "request") {
      throw invalidMessage('Message type "request" must be sent with request()', { field: "type" });
    }
  }
  const recipientId = value["recipientId"];
  if (!isValidParticipantId(recipientId)) {
    throw invalidMessage(`Invalid recipientId: ${String(recipientId)}`, { field: "recipientId" });
  }
  if (!("payload" in value)) {
    throw invalidMessage("Message payload is missing", { field: "payload" });
  }
  assertPayloadValue(value["payload"]);
  assertOptionalMetadata(value["metadata"]);
  assertOptionalCorrelationId(value["correlationId"]);
}

/** Validates the input of `request()`, including the anti-spoofing check against the authenticated sender. */
export function assertRequestInput(value: unknown, authenticatedSenderId: string): asserts value is RequestInput {
  if (!isPlainObject(value)) {
    throw invalidMessage("Request input must be an object", {});
  }
  assertNoSpoofedSender(value, authenticatedSenderId);
  const recipientId = value["recipientId"];
  if (!isValidParticipantId(recipientId)) {
    throw invalidMessage(`Invalid recipientId: ${String(recipientId)}`, { field: "recipientId" });
  }
  if (!("payload" in value)) {
    throw invalidMessage("Request payload is missing", { field: "payload" });
  }
  assertPayloadValue(value["payload"]);
  assertOptionalMetadata(value["metadata"]);
  assertOptionalCorrelationId(value["correlationId"]);
}

/** Validates the input of `broadcast()`, including the anti-spoofing check against the authenticated sender. */
export function assertBroadcastInput(value: unknown, authenticatedSenderId: string): asserts value is BroadcastInput {
  if (!isPlainObject(value)) {
    throw invalidMessage("Broadcast input must be an object", {});
  }
  assertNoSpoofedSender(value, authenticatedSenderId);
  if ("type" in value && value["type"] !== "event") {
    throw invalidMessage('Broadcast messages use type "event"', { field: "type", value: value["type"] });
  }
  if ("recipientId" in value && value["recipientId"] !== undefined) {
    throw invalidMessage("Broadcast input must not contain recipientId; pass the channel to broadcast()", { field: "recipientId" });
  }
  if (!("payload" in value)) {
    throw invalidMessage("Broadcast payload is missing", { field: "payload" });
  }
  assertPayloadValue(value["payload"]);
  assertOptionalMetadata(value["metadata"]);
  assertOptionalCorrelationId(value["correlationId"]);
}

export function assertTimeoutMs(value: unknown, name = "timeoutMs"): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new NexusError("COMM_INVALID_OPTION", `${name} must be a positive, finite number`, { details: { [name]: value } });
  }
}

function stringArray(value: unknown, field: string, check: (entry: unknown) => boolean): readonly string[] {
  if (!Array.isArray(value)) {
    throw new NexusError("COMM_PARTICIPANT_INVALID", `Permission "${field}" must be an array`, { details: { field } });
  }
  for (const entry of value) {
    if (typeof entry !== "string" || !check(entry)) {
      throw new NexusError("COMM_PARTICIPANT_INVALID", `Permission "${field}" contains an invalid entry: ${String(entry)}`, {
        details: { field },
      });
    }
  }
  return Object.freeze([...(value as string[])]);
}

/** Validates participant permissions and returns a frozen copy. */
export function normalizePermissions(participantId: string, value: unknown): Readonly<CommunicationPermissions> {
  if (value === undefined) return Object.freeze({});
  if (!isPlainObject(value)) {
    throw new NexusError("COMM_PARTICIPANT_INVALID", `Permissions for "${participantId}" must be an object`, {
      details: { participantId },
    });
  }
  for (const key of Object.keys(value)) {
    if (!(PERMISSION_KEYS as readonly string[]).includes(key)) {
      throw new NexusError("COMM_PARTICIPANT_INVALID", `Unknown permission "${key}" for "${participantId}"`, {
        details: { participantId, key },
      });
    }
  }
  const result: {
    allowedRecipients?: readonly string[];
    allowedTypes?: readonly MessageType[];
    allowBroadcast?: boolean;
    allowedChannels?: readonly string[];
  } = {};
  if (value["allowedRecipients"] !== undefined) {
    result.allowedRecipients = stringArray(value["allowedRecipients"], "allowedRecipients", isValidParticipantId);
  }
  if (value["allowedTypes"] !== undefined) {
    result.allowedTypes = stringArray(value["allowedTypes"], "allowedTypes", isValidMessageType) as readonly MessageType[];
  }
  if (value["allowBroadcast"] !== undefined) {
    if (typeof value["allowBroadcast"] !== "boolean") {
      throw new NexusError("COMM_PARTICIPANT_INVALID", `Permission "allowBroadcast" for "${participantId}" must be a boolean`, {
        details: { participantId, field: "allowBroadcast" },
      });
    }
    result.allowBroadcast = value["allowBroadcast"];
  }
  if (value["allowedChannels"] !== undefined) {
    result.allowedChannels = stringArray(value["allowedChannels"], "allowedChannels", isValidChannelName);
  }
  return Object.freeze(result);
}
