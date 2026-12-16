import { NexusError, toError } from "../../../core/engine/index.ts";

/** Serializes a JSON value or throws `DB_INVALID_OPTION` with a clear message. */
export function serializeJson(value: unknown, field = "value"): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (cause) {
    throw new NexusError("DB_INVALID_OPTION", `${field} is not JSON serializable`, {
      cause: toError(cause),
      details: { field },
    });
  }
  if (text === undefined || typeof value === "function" || typeof value === "bigint" || typeof value === "symbol") {
    throw new NexusError("DB_INVALID_OPTION", `${field} is not JSON serializable`, { details: { field } });
  }
  return text;
}

export function parseJson(text: string, field = "value"): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new NexusError("DB_INVALID_RECORD", `Stored ${field} is not valid JSON`, {
      cause: toError(cause),
      details: { field },
    });
  }
}
