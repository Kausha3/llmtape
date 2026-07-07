import { describe, it, expect, beforeEach } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { report, reportDir, createReplayFetch } from "../src/index.js";
import type { Tape, Pricing } from "../src/index.js";

function tape(over: Partial<Tape> & { response: Tape["response"] }): Tape {
  return {
    key: Math.random().toString(36).slice(2),
    recordedAt: "2026-07-07T00:00:00.000Z",
    request: { method: "POST", url: "https://api/x", body: "{}" },
    meta: { latencyMs: 100 },
    ...over,
  };
}

const jsonResp = (body: object) => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

describe("report: token extraction", () => {
  it("reads Anthropic usage (input_tokens / output_tokens)", () => {
    const r = report([
      tape({
        request: { method: "POST", url: "u", body: '{"model":"claude-opus-4"}' },
        response: jsonResp({ usage: { input_tokens: 100, output_tokens: 40 } }),
      }),
    ]);
    expect(r.tokens).toEqual({ inputTokens: 100, outputTokens: 40 });
    expect(r.byModel["claude-opus-4"]).toMatchObject({ interactions: 1, inputTokens: 100 });
  });

  it("reads OpenAI usage (prompt_tokens / completion_tokens)", () => {
    const r = report([
      tape({
        request: { method: "POST", url: "u", body: '{"model":"gpt-4o"}' },
        response: jsonResp({ usage: { prompt_tokens: 30, completion_tokens: 12 } }),
      }),
    ]);
    expect(r.tokens).toEqual({ inputTokens: 30, outputTokens: 12 });
  });

  it("reads usage out of a streaming SSE body", () => {
    const sse = [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":50,"output_tokens":0}}}',
      "",
      'data: {"type":"message_delta","usage":{"output_tokens":25}}',
      "",
    ].join("\n");
    const r = report([
      tape({
        request: { method: "POST", url: "u", body: '{"model":"claude-opus-4","stream":true}' },
        response: { status: 200, headers: { "content-type": "text/event-stream" }, body: sse },
      }),
    ]);
    expect(r.tokens).toEqual({ inputTokens: 50, outputTokens: 25 });
  });
});

describe("report: aggregation and edge cases", () => {
  it("sums latency and averages it", () => {
    const r = report([
      tape({ meta: { latencyMs: 100 }, response: jsonResp({}) }),
      tape({ meta: { latencyMs: 300 }, response: jsonResp({}) }),
    ]);
    expect(r.latencyMs).toEqual({ total: 400, average: 200 });
  });

  it("counts a usage-less tape without crashing (interactions up, tokens zero)", () => {
    const r = report([tape({ response: jsonResp({ hello: "world" }) })]);
    expect(r.interactions).toBe(1);
    expect(r.tokens).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it("returns average 0 for no tapes", () => {
    expect(report([]).latencyMs.average).toBe(0);
  });

  it("computes cost only when pricing is supplied", () => {
    const tapes = [
      tape({
        request: { method: "POST", url: "u", body: '{"model":"claude-opus-4"}' },
        response: jsonResp({ usage: { input_tokens: 1_000_000, output_tokens: 500_000 } }),
      }),
    ];
    expect(report(tapes).costUsd).toBeUndefined();

    const pricing: Pricing = { "claude-opus-4": { inputPerMTok: 15, outputPerMTok: 75 } };
    // 1M input * $15/M + 0.5M output * $75/M = 15 + 37.5 = 52.5
    expect(report(tapes, pricing).costUsd).toBeCloseTo(52.5);
  });
});

describe("report: end-to-end over a really-recorded tape", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-report-"));
  });

  it("reports on a tape recorded from the real Anthropic SDK", async () => {
    const message = {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-20250101",
      content: [{ type: "text", text: "Paris." }],
      stop_reason: "end_turn",
      usage: { input_tokens: 12, output_tokens: 8 },
    };
    const server = createServer((req, res) => {
      req.on("data", () => {});
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(message));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;

    const client = new Anthropic({
      apiKey: "sk-ant-FAKE",
      baseURL: `http://127.0.0.1:${port}`,
      maxRetries: 0,
      fetch: createReplayFetch({ mode: "record", tapeDir: dir }),
    });
    await client.messages.create({
      model: "claude-opus-4-20250101",
      max_tokens: 32,
      messages: [{ role: "user", content: "capital of France?" }],
    });
    await new Promise<void>((r) => server.close(() => r()));

    const r = reportDir(dir);
    expect(r.interactions).toBe(1);
    expect(r.tokens).toEqual({ inputTokens: 12, outputTokens: 8 });
    expect(r.byModel["claude-opus-4-20250101"]?.interactions).toBe(1);
  });
});
