import { describe, it, expect, beforeEach } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { createReplayFetch } from "../src/index.js";

// A real Anthropic-style SSE stream for "Paris is the capital.".
const SSE =
  [
    'event: message_start',
    'data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-4-20250101","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":0}}}',
    "",
    "event: content_block_start",
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
    "",
    "event: content_block_delta",
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Paris"}}',
    "",
    "event: content_block_delta",
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" is the capital."}}',
    "",
    "event: content_block_stop",
    'data: {"type":"content_block_stop","index":0}',
    "",
    "event: message_delta",
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":8}}',
    "",
    "event: message_stop",
    'data: {"type":"message_stop"}',
    "",
    "",
  ].join("\n");

function startMockStreamingAnthropic() {
  let hits = 0;
  const server = createServer((req, res) => {
    hits++;
    req.on("data", () => {});
    req.on("end", () => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(SSE);
    });
  });
  return new Promise<{ url: string; hits: () => number; close: () => Promise<void> }>(
    (resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        resolve({
          url: `http://127.0.0.1:${port}`,
          hits: () => hits,
          close: () => new Promise((r) => server.close(() => r())),
        });
      });
    },
  );
}

const REQUEST = {
  model: "claude-opus-4-20250101",
  max_tokens: 64,
  messages: [{ role: "user" as const, content: "capital of France?" }],
  stream: true as const,
};

async function collectText(stream: AsyncIterable<Anthropic.RawMessageStreamEvent>) {
  let text = "";
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      text += event.delta.text;
    }
  }
  return text;
}

describe("streaming: real SDK with stream: true through createReplayFetch", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-stream-"));
  });

  it("records a streamed response, then replays it with the server DOWN", async () => {
    const mock = await startMockStreamingAnthropic();

    const recClient = new Anthropic({
      apiKey: "sk-ant-FAKE-KEY",
      baseURL: mock.url,
      maxRetries: 0,
      fetch: createReplayFetch({ mode: "record", tapeDir: dir }),
    });
    const recordedText = await collectText(await recClient.messages.create(REQUEST));

    expect(recordedText).toBe("Paris is the capital.");
    expect(mock.hits()).toBe(1);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(1);

    await mock.close();

    const repClient = new Anthropic({
      apiKey: "sk-ant-FAKE-KEY",
      baseURL: mock.url,
      maxRetries: 0,
      fetch: createReplayFetch({ mode: "replay", tapeDir: dir }),
    });
    const replayedText = await collectText(await repClient.messages.create(REQUEST));

    expect(replayedText).toBe("Paris is the capital.");
    expect(mock.hits()).toBe(1); // replay touched no network
  });
});
