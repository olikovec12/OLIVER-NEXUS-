import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createClaudeProvider, DEFAULT_CLAUDE_MODEL, type AnthropicFetch } from "../modules/ai/claude/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function fakeFetch(responder: (call: Call) => { status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = [];
  const impl: AnthropicFetch = async (url, init) => {
    const call: Call = { url, method: init.method, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }) };
    calls.push(call);
    const result = responder(call);
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => result.text ?? JSON.stringify(result.json ?? {}),
    };
  };
  return { impl, calls };
}

describe("ai: claude", () => {
  it("validates options and requires an API key", async () => {
    assert.throws(() => createClaudeProvider(null as never), code("AI_INVALID_OPTION"));
    assert.throws(() => createClaudeProvider({ baseUrl: "not a url" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createClaudeProvider({ baseUrl: "ftp://x.test" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createClaudeProvider({ model: "" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createClaudeProvider({ apiVersion: "" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createClaudeProvider({ fetchImpl: "no" as never }), code("AI_INVALID_OPTION"));
    assert.throws(() => createClaudeProvider({ timeoutMs: 0 }), code("AI_INVALID_OPTION"));
    const { impl } = fakeFetch(() => ({ json: {} }));
    const provider = createClaudeProvider({ env: {}, fetchImpl: impl });
    await assert.rejects(provider.connect(), code("AI_NOT_CONFIGURED"));
    assert.equal(provider.defaultModel, DEFAULT_CLAUDE_MODEL);
    assert.equal(provider.isConnected(), false);
  });

  it("connects with a key, lists models and sends chat requests", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.method === "GET") return { json: { data: [{ id: "claude-sonnet-4-5" }, { id: "claude-haiku-4-5" }] } };
      return {
        json: {
          model: "claude-sonnet-4-5-20260929",
          content: [
            { type: "text", text: "Hello" },
            { type: "text", text: "!" },
          ],
          stop_reason: "end_turn",
          usage: { input_tokens: 5, output_tokens: 2 },
        },
      };
    });
    const provider = createClaudeProvider({ apiKey: "sk-ant-test", fetchImpl: impl });
    assert.equal(provider.id, "claude");
    await provider.connect();
    assert.equal(provider.isConnected(), true);
    assert.equal(calls[0]?.url, "https://api.anthropic.com/v1/models");
    assert.equal(calls[0]?.headers["x-api-key"], "sk-ant-test");
    assert.equal(calls[0]?.headers["anthropic-version"], "2023-06-01");
    assert.deepEqual(await provider.listModels(), ["claude-haiku-4-5", "claude-sonnet-4-5"]);
    const reply = await provider.chat({
      system: "Be brief.",
      messages: [{ role: "system", content: "Extra rule." }, { role: "user", content: "Hi" }],
      temperature: 0.2,
      maxTokens: 50,
    });
    assert.deepEqual(reply, {
      provider: "claude",
      model: "claude-sonnet-4-5-20260929",
      content: "Hello!",
      finishReason: "end_turn",
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
    });
    const post = calls.find((call) => call.method === "POST");
    assert.equal(post?.url, "https://api.anthropic.com/v1/messages");
    assert.equal(post?.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(post?.body ?? "{}"), {
      model: "claude-sonnet-4-5",
      max_tokens: 50,
      system: "Be brief.\n\nExtra rule.",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
    });
    provider.disconnect();
    assert.equal(provider.isConnected(), false);
  });

  it("uses default max tokens, custom base URL and model, and sends no usage when missing", async () => {
    const { impl, calls } = fakeFetch(() => ({
      json: { model: "claude-custom", content: [{ type: "text", text: "ok" }] },
    }));
    const provider = createClaudeProvider({ apiKey: "sk-ant-test", baseUrl: "https://api.test/", fetchImpl: impl });
    const reply = await provider.chat({ model: "claude-custom", messages: [{ role: "user", content: "Hi" }] });
    assert.deepEqual(reply, { provider: "claude", model: "claude-custom", content: "ok", finishReason: null, usage: null });
    assert.equal(calls[0]?.url, "https://api.test/v1/messages");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), {
      model: "claude-custom",
      max_tokens: 1024,
      messages: [{ role: "user", content: "Hi" }],
    });
  });

  it("rejects system-only messages and invalid parameters", async () => {
    const { impl } = fakeFetch(() => ({ json: { content: [{ type: "text", text: "ok" }] } }));
    const provider = createClaudeProvider({ apiKey: "sk-ant-test", fetchImpl: impl });
    await assert.rejects(provider.chat({ messages: [{ role: "system", content: "only system" }] }), code("AI_INVALID_OPTION"));
    await assert.rejects(provider.chat({ messages: [{ role: "user", content: "Hi" }], temperature: 2 }), code("AI_INVALID_OPTION"));
    await assert.rejects(provider.chat({ messages: [{ role: "user", content: "Hi" }], maxTokens: 0 }), code("AI_INVALID_OPTION"));
    await assert.rejects(provider.chat({ messages: [{ role: "user", content: "Hi" }], model: "" }), code("AI_INVALID_OPTION"));
    await assert.rejects(provider.chat(null as never), code("AI_INVALID_OPTION"));
  });

  it("maps authentication, rate limit, HTTP, JSON and network failures", async () => {
    const { impl } = fakeFetch((call) => {
      const body = JSON.parse(call.body ?? "{}") as { model?: string };
      if (body.model === "unauthorized") return { status: 401, text: "bad key" };
      if (body.model === "forbidden") return { status: 403, text: "forbidden" };
      if (body.model === "limited") return { status: 429, text: "slow down" };
      if (body.model === "broken") return { status: 500, text: "server error" };
      if (body.model === "bad-json") return { text: "not json" };
      if (body.model === "no-content") return { json: { model: "x" } };
      return { json: { content: [{ type: "tool_use" }] } };
    });
    const provider = createClaudeProvider({ apiKey: "sk-ant-test", fetchImpl: impl });
    const ask = (model: string) => provider.chat({ model, messages: [{ role: "user", content: "Hi" }] });
    await assert.rejects(ask("unauthorized"), code("AI_AUTHENTICATION_FAILED"));
    await assert.rejects(ask("forbidden"), code("AI_AUTHENTICATION_FAILED"));
    await assert.rejects(ask("limited"), code("AI_RATE_LIMITED"));
    await assert.rejects(ask("broken"), (error: unknown) => isNexusError(error, "AI_REQUEST_FAILED") && (error.details.status as number) === 500);
    await assert.rejects(ask("bad-json"), code("AI_RESPONSE_INVALID"));
    await assert.rejects(ask("no-content"), code("AI_RESPONSE_INVALID"));
    await assert.rejects(ask("no-text"), code("AI_RESPONSE_INVALID"));
    await assert.rejects(provider.listModels(), code("AI_RESPONSE_INVALID"));
    const offline = createClaudeProvider({ apiKey: "sk-ant-test", fetchImpl: async () => { throw new Error("offline"); } });
    await assert.rejects(offline.connect(), code("AI_REQUEST_FAILED"));
  });
});
