# core/communication/

**Status: implemented (Task 3).**

The in-process communication system that lets NEXUS modules talk without importing each other. It builds on the NEXUS CORE logger, redaction, error handling and `Logger` system in `core/engine/`. It has no runtime dependencies beyond Node.js and is written in strict TypeScript.

Import everything from the public entry point:

```ts
import {
  createCommunicationManager,
  ChannelManager,
  MESSAGE_TYPES,
  type NexusMessage,
} from "./index.ts";
```

Files other than `index.ts` are internal and may change. See [`API.md`](API.md) for the complete API reference.

## Files

| File | Responsibility |
| --- | --- |
| `index.ts` | Public API. |
| `types.ts` | Unified message format, participant, permission and handle contracts. |
| `communication-manager.ts` | `CommunicationManager`: participants, routing, request/response matching, timeouts, channels integration. |
| `request-tracker.ts` | Pending requests: correlation matching, timeouts, cancellation and cleanup. |
| `participants.ts` | Participant registration normalization and permission checks. |
| `channels.ts` | `ChannelManager`: named channels, subscribers and broadcasting. |
| `validation.ts` | Message structure, input, participant id, channel name, permissions and timeout validation. |

## Quick start

```ts
import { createCommunicationManager } from "./core/communication/index.ts";
import { Logger, createMemorySink } from "./core/engine/index.ts";

const manager = createCommunicationManager({
  logger: new Logger({ scope: "comm", sinks: [createMemorySink().sink] }),
  requestTimeoutMs: 5_000,
});

manager.registerParticipant({
  id: "storage",
  permissions: { allowedRecipients: ["ai", "workflow"] },
  handler: async (message) => {
    if (message.type === "request") return { saved: true };
    return undefined;
  },
});

const ai = manager.registerParticipant({ id: "ai" });

await ai.send({ recipientId: "storage", payload: { path: "/project/a.blend" } });
const response = await ai.request({ recipientId: "storage", payload: { action: "save" } });
```

## Unified message format

Every message delivered by the system has these fields:

| Field | Type | Description |
| --- | --- | --- |
| `messageId` | `string` | Unique id, assigned by the manager. |
| `senderId` | `string` | Registered participant that sent the message. Assigned by the manager from the authenticated caller. |
| `recipientId` | `string` | Target participant id, or the channel name for a broadcast. |
| `type` | `"event" \| "request" \| "response" \| "error"` | Protocol message kind. |
| `payload` | `unknown` | Redacted message data. Must be defined. |
| `timestamp` | `string` | ISO 8601 timestamp from the manager clock. |
| `metadata` | `Readonly<Record<string, unknown>>` | Redacted metadata object. Always present. |
| `correlationId` | `string \| undefined` | Request/response correlation id. Always set on requests, responses and error responses. |

Messages and their metadata are frozen. `validateMessage(value)` and `assertMessageStructure(value)` check the structure and throw `COMM_MESSAGE_INVALID` for missing or malformed fields.

## Communication Manager

```ts
const manager = createCommunicationManager({
  logger,             // optional Logger, default scope "communication"
  redactor,           // optional Redactor, default createRedactor()
  requestTimeoutMs,   // default 30 000 ms
  clock,              // optional () => Date
  generateId,         // optional () => string
  channels,           // optional ChannelManager
  onHandlerError,     // optional (error, message) => void
});
```

### Participants

```ts
const handle = manager.registerParticipant({ id: "storage", permissions, handler });
manager.registerParticipant("ai");                 // participant without a handler
manager.onMessage("ai", (message) => { /* ... */ }); // add or remove handlers
const off = manager.onMessage("ai", handler);
manager.hasParticipant("ai");
manager.listParticipants();
manager.getParticipant("storage");                 // { id, permissions }
manager.unregisterParticipant("storage");
const bound = manager.handle("ai");                // participant-bound handle
```

- Participant ids use the same format as module ids (`MODULE_ID_PATTERN`).
- A participant may have several handlers. Every direct message goes to all of them.
- Registering an existing id throws `COMM_PARTICIPANT_DUPLICATE`. Unknown ids throw `COMM_PARTICIPANT_NOT_FOUND` on unregister or lookup.
- Unregistering removes the participant's handlers, channel subscriptions and pending requests (those requests reject with `COMM_PARTICIPANT_NOT_FOUND`).

### Sending

```ts
const result = await manager.send("ai", {
  recipientId: "storage",
  payload: { path: "/project/a.blend" },
  metadata: { priority: 1 },
  correlationId: "optional-id",
});
result.message;    // the delivered NexusMessage
result.delivered;  // number of handlers that succeeded
result.errors;     // COMM_DELIVERY_FAILED errors for failing handlers
```

- `type` defaults to `"event"`. Use `request()` for requests; `type: "request"` in `send()` is rejected with `COMM_MESSAGE_INVALID`.
- A handler that throws does not stop the other handlers and does not make `send()` reject. Each failure is reported in `result.errors`, passed to `onHandlerError` and logged (with secrets redacted).
- Sending to a participant without handlers throws `COMM_NO_HANDLER`.
- Unknown sender throws `COMM_SENDER_UNKNOWN`; unknown recipient throws `COMM_RECIPIENT_UNKNOWN`.

### Request / response

```ts
const response = await manager.request<{ saved: boolean }>(
  "ai",
  { recipientId: "storage", payload: { action: "save" } },
  { timeoutMs: 2_000 },
);
response.correlationId; // matches the request
response.payload;       // redacted response value
```

- `request()` assigns a unique `correlationId` unless the caller provides one. A duplicate pending `correlationId` throws `COMM_CORRELATION_CONFLICT`.
- The recipient's handlers receive a message with `type: "request"`. The first non-`undefined` return value becomes the response payload (handler returning nothing produces `null`).
- The response message has `type: "response"`, `senderId` = responder, `recipientId` = requester, the same `correlationId` and `metadata.inReplyTo` = request `messageId`.
- If a handler throws, the manager sends an error response (`type: "error"`, payload `{ code, message, details? }`) and the requester's promise rejects with `COMM_REQUEST_REJECTED`. `cause` is a `NexusError` with the responder's code, and `details.responderCode` contains it. Error messages are redacted.
- When the timeout expires, the pending request is removed and the promise rejects with `COMM_REQUEST_TIMEOUT`. Late responses for that correlation id are dropped and logged.
- `manager.cancelRequest(correlationId)` rejects a pending request with `COMM_REQUEST_CANCELLED` and returns whether it was pending.
- `manager.pendingRequestCount` reports the number of pending requests.
- A response or error message sent with `send()` is accepted only from the expected responder to the expected requester. Anything else throws `COMM_SPOOFING`. A response with no pending request throws `COMM_RESPONSE_UNMATCHED`.

### Channels

```ts
manager.createChannel("updates", "ai");            // optional owner
manager.subscribe("storage", "updates", (message) => { /* ... */ });
manager.unsubscribe("storage", "updates", handler);
await manager.broadcast("ai", "updates", { payload: { status: "ready" } });
manager.getChannel("updates");
manager.listChannels();
manager.deleteChannel("updates", "ai");            // only the owner may delete
```

- Broadcast messages have `type: "event"`, `recipientId` = channel name and `metadata.channel` = channel name. All subscribed handlers receive them; a failing handler does not stop delivery to others and is reported in `result.errors`.
- Channel names match `/^[a-z][a-z0-9._-]*$/`. Duplicate channels throw `COMM_CHANNEL_DUPLICATE`; unknown channels throw `COMM_CHANNEL_NOT_FOUND`.
- `ChannelManager` can also be used on its own for named publish/subscribe: `createChannel`, `deleteChannel`, `subscribe`, `unsubscribe`, `removeSubscriber`, `broadcast`, `subscribers`, `subscriberCount`, `getChannel`, `listChannels`, `clear`.

## Validation

Input and messages are validated before anything is delivered:

- Required fields: `messageId`, `senderId`, `recipientId`, `type`, `payload`, `timestamp`, `metadata`; `correlationId` is optional but validated when present.
- Allowed message types: `event`, `request`, `response`, `error`.
- Participant ids, channel names, metadata objects, correlation ids and payloads are checked for type and format.
- Sender and recipient existence is checked for every send and request.
- Timeouts and manager options must be positive, finite numbers (`COMM_INVALID_OPTION`).

Validation failures throw `COMM_MESSAGE_INVALID`, `COMM_PARTICIPANT_INVALID` or `COMM_CHANNEL_INVALID` with a `details.field` entry.

## Security

- **Authentication by argument:** the sender id is a required argument to `send`, `request`, `broadcast` and the bound handle. A message input that contains a different `senderId` throws `COMM_SPOOFING`. The manager always assigns a fresh `messageId` and `timestamp`.
- **Response verification:** only the expected responder can resolve a pending request, and only for the expected requester. Forged or misrouted responses throw `COMM_SPOOFING` and never resolve the request.
- **Authorization:** `CommunicationPermissions` limits `allowedRecipients`, `allowedTypes`, `allowBroadcast` and `allowedChannels`. Violations throw `COMM_UNAUTHORIZED` with details. Permissions are validated on registration and frozen.
- **Redaction:** every payload and metadata object passes through the NEXUS CORE redactor before delivery. Handler error messages, error responses and logs are redacted too. Secrets never reach recipients or logs.
- **Module isolation:** handlers belong to one participant. A participant receives only messages addressed to it or broadcasts on channels it subscribes to. The manager never imports or exposes another participant's handler. Unregistering removes handlers and channel subscriptions.

## Errors

All communication errors are `NexusError` instances with these codes (added to `NexusErrorCodes`):

`COMM_PARTICIPANT_INVALID`, `COMM_PARTICIPANT_DUPLICATE`, `COMM_PARTICIPANT_NOT_FOUND`, `COMM_MESSAGE_INVALID`, `COMM_SENDER_UNKNOWN`, `COMM_RECIPIENT_UNKNOWN`, `COMM_UNAUTHORIZED`, `COMM_SPOOFING`, `COMM_NO_HANDLER`, `COMM_DELIVERY_FAILED`, `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_DUPLICATE`, `COMM_CHANNEL_NOT_FOUND`, `COMM_REQUEST_TIMEOUT`, `COMM_REQUEST_REJECTED`, `COMM_REQUEST_CANCELLED`, `COMM_RESPONSE_UNMATCHED`, `COMM_CORRELATION_CONFLICT`, `COMM_INVALID_OPTION`.

Use `isNexusError(error, "COMM_SPOOFING")` to branch on a code.

## Not part of this module yet

Cross-process transport between the core and the desktop application, GUI, AI Manager, connectors and workflow execution belong to later tasks. This module delivers messages in-process only.
