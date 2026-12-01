/**
 * Contract tests for the OpenAI chat adapter, driven through the real
 * `openai` SDK against a stubbed `fetch` that serves Responses API
 * server-sent events. Nothing reaches the network.
 *
 * Going through the SDK (rather than mocking `openai`) is deliberate: these
 * tests pin how the installed SDK version parses the stream, so an SDK bump
 * that changes event shapes or error handling fails here first.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmEvent, LlmRequest } from "@/agent/llm/types";

const log = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/server/logger", () => ({ logger: log }));

const { OpenAiAdapter } = await import("@/agent/llm/openai");

type SseEvent = { event: string; data: Record<string, unknown> };

function sseResponse(events: readonly SseEvent[]): Response {
  const body = events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify({ type: e.event, ...e.data })}\n\n`)
    .join("");
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  // The SDK resolves the global fetch when the client is constructed, so the
  // stub has to be in place before `new OpenAiAdapter(...)`.
  vi.stubGlobal("fetch", fetchMock);
  for (const fn of Object.values(log)) fn.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeAdapter(prices: { input?: number; output?: number } = {}) {
  return new OpenAiAdapter({
    apiKey: "sk-test",
    label: "Test",
    model: "gpt-test",
    inputPriceCentsPerMtok: prices.input ?? null,
    outputPriceCentsPerMtok: prices.output ?? null,
  });
}

const baseRequest: LlmRequest = {
  model: "",
  messages: [
    { role: "system", content: "You are a test." },
    { role: "user", content: "Hi" },
  ],
  tools: [
    {
      name: "search_items",
      description: "Search items",
      parameters: { type: "object", properties: { q: { type: "string" } } },
    },
  ],
};

async function collect(stream: AsyncIterable<LlmEvent>): Promise<LlmEvent[]> {
  const out: LlmEvent[] = [];
  for await (const event of stream) out.push(event);
  return out;
}

describe("OpenAiAdapter.streamMessages", () => {
  it("maps text deltas, an assembled tool call, and usage from the Responses stream", async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        { event: "response.output_text.delta", data: { item_id: "msg_1", delta: "Hel" } },
        { event: "response.output_text.delta", data: { item_id: "msg_1", delta: "lo" } },
        {
          event: "response.output_item.added",
          data: {
            output_index: 1,
            item: {
              type: "function_call",
              id: "fc_1",
              call_id: "call_1",
              name: "search_items",
              arguments: "",
              status: "in_progress",
            },
          },
        },
        {
          event: "response.function_call_arguments.delta",
          data: { item_id: "fc_1", output_index: 1, delta: '{"q":' },
        },
        {
          event: "response.function_call_arguments.delta",
          data: { item_id: "fc_1", output_index: 1, delta: '"bug"}' },
        },
        {
          event: "response.function_call_arguments.done",
          data: { item_id: "fc_1", output_index: 1, arguments: '{"q":"bug"}' },
        },
        {
          event: "response.completed",
          data: {
            response: {
              id: "resp_1",
              status: "completed",
              output: [],
              usage: { input_tokens: 1_000_000, output_tokens: 500_000, total_tokens: 1_500_000 },
            },
          },
        },
      ]),
    );

    const events = await collect(
      makeAdapter({ input: 100, output: 400 }).streamMessages(baseRequest),
    );

    expect(events).toEqual([
      { kind: "text_delta", delta: "Hel" },
      { kind: "text_delta", delta: "lo" },
      { kind: "tool_call", call: { id: "fc_1", name: "search_items", arguments: { q: "bug" } } },
      { kind: "usage", tokensIn: 1_000_000, tokensOut: 500_000, costCents: 300 },
      { kind: "done" },
    ]);
  });

  it("sends a streaming Responses request with the adapter's model and tools", async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        {
          event: "response.completed",
          data: { response: { id: "resp_1", status: "completed", output: [] } },
        },
      ]),
    );

    await collect(makeAdapter().streamMessages({ ...baseRequest, maxOutputTokens: 256 }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/\/responses$/);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "gpt-test",
      stream: true,
      max_output_tokens: 256,
      tools: [{ type: "function", name: "search_items", strict: false }],
    });
    expect(body).not.toHaveProperty("temperature");
  });

  it("turns an SSE `error` event into a single error event (the SDK throws it as APIError)", async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        { event: "response.output_text.delta", data: { item_id: "msg_1", delta: "partial" } },
        {
          event: "error",
          data: { code: "server_error", message: "upstream exploded", param: null },
        },
        // Anything after the error must not be surfaced.
        { event: "response.output_text.delta", data: { item_id: "msg_1", delta: "late" } },
      ]),
    );

    const events = await collect(makeAdapter().streamMessages(baseRequest));

    expect(events).toEqual([
      { kind: "text_delta", delta: "partial" },
      { kind: "error", message: "upstream exploded" },
    ]);
    // openai v7 throws on `event: error` instead of yielding it, so the
    // adapter's catch path (not the in-loop `type === "error"` branch) runs.
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0]?.[1]).toBe("llm: stream threw");
  });

  it("yields an error event when the request fails before the stream opens", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: "bad key", type: "invalid_request_error" } }),
        {
          status: 401,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    const events = await collect(makeAdapter().streamMessages(baseRequest));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "error" });
    expect((events[0] as { message: string }).message).toContain("bad key");
    expect(log.error.mock.calls[0]?.[1]).toBe("llm: request failed before stream");
  });
});
