import { NexusError } from "../engine/index.ts";
import type { CommunicationPermissions, MessageHandler, MessageType } from "./types.ts";
import { assertParticipantId, isPlainObject, normalizePermissions } from "./validation.ts";

export interface ParticipantRecord {
  readonly id: string;
  readonly permissions: Readonly<CommunicationPermissions>;
  readonly handlers: MessageHandler[];
}

/** Validates a participant registration and returns its internal record. */
export function normalizeRegistration(registration: unknown): ParticipantRecord {
  if (typeof registration === "string") {
    assertParticipantId(registration);
    return { id: registration, permissions: Object.freeze({}), handlers: [] };
  }
  if (!isPlainObject(registration)) {
    throw new NexusError("COMM_PARTICIPANT_INVALID", "Participant registration must be an object or a participant id", {});
  }
  const id = registration["id"];
  assertParticipantId(id);
  const handlers: MessageHandler[] = [];
  const single = registration["handler"];
  if (single !== undefined) {
    if (typeof single !== "function") {
      throw new NexusError("COMM_PARTICIPANT_INVALID", `Handler for participant "${id}" must be a function`, { details: { participantId: id } });
    }
    handlers.push(single as MessageHandler);
  }
  const list = registration["handlers"];
  if (list !== undefined) {
    if (!Array.isArray(list)) {
      throw new NexusError("COMM_PARTICIPANT_INVALID", `Handlers for participant "${id}" must be an array`, { details: { participantId: id } });
    }
    for (const handler of list) {
      if (typeof handler !== "function") {
        throw new NexusError("COMM_PARTICIPANT_INVALID", `Handler for participant "${id}" must be a function`, { details: { participantId: id } });
      }
      handlers.push(handler as MessageHandler);
    }
  }
  const permissions = normalizePermissions(id, registration["permissions"]);
  return { id, permissions, handlers };
}

function unauthorized(participantId: string, action: string, details: Readonly<Record<string, unknown>>): NexusError {
  return new NexusError("COMM_UNAUTHORIZED", `Participant "${participantId}" is not allowed to ${action}`, {
    details: { participantId, ...details },
  });
}

/** Checks outgoing communication permissions for a message, request or broadcast. */
export function assertOutgoingPermission(
  participant: ParticipantRecord,
  type: MessageType,
  target: { readonly recipientId?: string; readonly channel?: string },
): void {
  const permissions = participant.permissions;
  if (permissions.allowedTypes !== undefined && !permissions.allowedTypes.includes(type)) {
    throw unauthorized(participant.id, `send message type "${type}"`, { type, allowedTypes: permissions.allowedTypes });
  }
  if (target.recipientId !== undefined && permissions.allowedRecipients !== undefined && !permissions.allowedRecipients.includes(target.recipientId)) {
    throw unauthorized(participant.id, `send a message to "${target.recipientId}"`, {
      recipientId: target.recipientId,
      allowedRecipients: permissions.allowedRecipients,
    });
  }
  if (target.channel !== undefined) {
    if (permissions.allowBroadcast === false) {
      throw unauthorized(participant.id, `broadcast on channel "${target.channel}"`, { channel: target.channel });
    }
    if (permissions.allowedChannels !== undefined && !permissions.allowedChannels.includes(target.channel)) {
      throw unauthorized(participant.id, `broadcast on channel "${target.channel}"`, {
        channel: target.channel,
        allowedChannels: permissions.allowedChannels,
      });
    }
  }
}
