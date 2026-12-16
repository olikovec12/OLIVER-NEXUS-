import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createChatGPTProvider, DEFAULT_CHATGPT_MODEL, type OpenAIFetch } from "../modules/ai/chatgpt/index.ts";
import { normalizeMessages } from "../modules/ai/types.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function fakeFetch(responder: (call: Call) => { status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = [];
  const impl: OpenAIFetch = async (url, init) => {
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

describe("ai: chatgpt", () => {
  it("validates options and requires an API key", async () => {
    assert.throws(() => createChatGPTProvider(null as never), code("AI_INVALID_OPTION"));
    assert.throws(() => createChatGPTProvider({ baseUrl: "not a url" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createChatGPTProvider({ baseUrl: "ftp://x.test" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createChatGPTProvider({ model: "" }), code("AI_INVALID_OPTION"));
    assert.throws(() => createChatGPTProvider({ fetchImpl: "no" as never }), code("AI_INVALID_OPTION"));
    assert.throws(() => createChatGPTProvider({ timeoutMs: 0 }), code("AI_INVALID_OPTION"));
    assert.throws(() => createChatGPTProvider({ organization: "" }), code("AI_INVALID_OPTION"));
    const { impl } = fakeFetch(() => ({ json: {} }));
    const provider = createChatGPTProvider({ env: {}, fetchImpl: impl });
    await assert.rejects(provider.connect(), code("AI_NOT_CONFIGURED"));
    assert.equal(provider.defaultModel, DEFAULT_CHATGPT_MODEL);
    assert.equal(provider.isConnected(), false);
  });

  it("connects with a key, lists models and sends chat requests", async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.method === "GET") return { json: { data: [{ id: "gpt-4o-mini" }, { id: "gpt-4o" }] } };
      return {
        json: {
          model: "gpt-4o-mini-2026",
          choices: [{ message: { content: "Hello!" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        },
      };
    });
    const provider = createChatGPTProvider({ apiKey: "sk-test", fetchImpl: impl, organization: "org-1" });
    assert.equal(provider.id, "chatgpt");
    await provider.connect();
    assert.equal(provider.isConnected(), true);
    assert.equal(calls[0]?.url, "https://api.openai.com/v1/models");
    assert.equal(calls[0]?.headers.Authorization, "Bearer sk-test");
    assert.equal(calls[0]?.headers["OpenAI-Organization"], "org-1");
    assert.deepEqual(await provider.listModels(), ["gpt-4o", "gpt-4o-mini"]);
    const reply = await provider.chat({
      system: "Be brief.",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
      maxTokens: 50,
    });
    assert.deepEqual(reply, {
      provider: "chatgpt",
      model: "gpt-4o-mini-2026",
      content: "Hello!",
      finishReason: "stop",
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
    });
    const post = calls.find((call) => call.method === "POST");
    assert.equal(post?.url, "https://api.openai.com/v1/chat/completions");
    assert.equal(post?.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(post?.body ?? "{}"), {
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Hi" },
      ],
      temperature: 0.2,
      max_tokens: 50,
    });
    provider.disconnect();
    assert.equal(provider.isConnected(), false);
  });

  it("uses a custom model and base URL and sends no usage when missing", async () => {
    const { impl, calls } = fakeFetch(() => ({
      json: { model: "custom-model", choices: [{ message: { content: "ok" } }] },
    }));
    const provider = createChatGPTProvider({ apiKey: "sk-test", baseUrl: "https://api.test/v1/", fetchImpl: impl });
    const reply = await provider.chat({ model: "custom-model", messages: [{ role: "user", content: "Hi" }] });
    assert.deepEqual(reply, { provider: "chatgpt", model: "custom-model", content: "ok", finishReason: null, usage: null });
    assert.equal(calls[0]?.url, "https://api.test/v1/chat/completions");
    assert.equal(JSON.parse(calls[0]?.body ?? "{}").model, "custom-model");
  });

  it("validates chat requests", () => {
    assert.throws(() => normalizeMessages(null), code("AI_INVALID_OPTION"));
    assert.throws(() => normalizeMessages({ messages: "no" }), code("AI_INVALID_OPTION"));
    assert.throws(() => normalizeMessages({ messages: [] }), code("AI_INVALID_OPTION"));
    assert.throws(() => normalizeMessages({ messages: [null] }), code("AI_INVALID_OPTION"));
    assert.throws(() => normalizeMessages({ messages: [{ role: "other", content: "x" }] }), code("AI_INVALID_OPTION"));
    assert.throws(() => normalizeMessages({ messages: [{ role: "user", content: 1 }] }), code("AI_INVALID_OPTION"));
    assert.throws(() => normalizeMessages({ messages: [{ role: "user", content: "x" }], system: 1 }), code("AI_INVALID_OPTION"));
    assert.deepEqual(normalizeMessages({ messages: [{ role: "user", content: "x" }], system: "" }), {
      messages: [{ role: "user", content: "x" }],
    });
  });

  it("maps authentication, rate limit, HTTP, JSON and network failures", async () => {
    const { impl } = fakeFetch((call) => {
      const body = JSON.parse(call.body ?? "{}") as { model?: string };
      if (body.model === "unauthorized") return { status: 401, text: "bad key" };
      if (body.model === "limited") return { status: 429, text: "slow down" };
      if (body.model === "broken") return { status: 500, text: "server error" };
      if (body.model === "bad-json") return { text: "not json" };
      if (body.model === "empty") return { json: { choices: [] } };
      return { json: { data: "not an array" } };
    });
    const provider = createChatGPTProvider({ apiKey: "sk-test", fetchImpl: impl });
    const ask = (model: string) => provider.chat({ model, messages: [{ role: "user", content: "Hi" }] });
    await assert.rejects(ask("unauthorized"), code("AI_AUTHENTICATION_FAILED"));
    await assert.rejects(ask("limited"), code("AI_RATE_LIMITED"));
    await assert.rejects(ask("broken"), (error: unknown) => isNexusError(error, "AI_REQUEST_FAILED") && (error.details.status as number) === 500);
    await assert.rejects(ask("bad-json"), code("AI_RESPONSE_INVALID"));
    await assert.rejects(ask("empty"), code("AI_RESPONSE_INVALID"));
    await assert.rejects(provider.listModels(), code("AI_RESPONSE_INVALID"));
    await assert.rejects(provider.chat({ messages: [{ role: "user", content: "Hi" }], temperature: 3 }), code("AI_INVALID_OPTION"));
    await assert.rejects(provider.chat({ messages: [{ role: "user", content: "Hi" }], maxTokens: 1.5 }), code("AI_INVALID_OPTION"));
    const offline = createChatGPTProvider({ apiKey: "sk-test", fetchImpl: async () => { throw new Error("offline"); } });
    await assert.rejects(offline.connect(), code("AI_REQUEST_FAILED"));
  });
});
