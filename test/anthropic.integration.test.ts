import { describe, it, expect, beforeEach } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { createReplayFetch } from "../src/index.js";

// A minimal stand-in for the Anthropic messages endpoint. Returns a valid
// Message payload and counts how many times it's actually hit.
const MESSAGE = {
  id: "msg_test_123",
  type: "message",
  role: "assistant",
  model: "claude-opus-4-20250101",
  content: [{ type: "text", text: "Paris is the capital of France." }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 12, output_tokens: 8 },
};

function startMockAnthropic() {
  let hits = 0;
  const server = createServer((req, res) => {
    hits++;
    req.on("data", () => {});
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(MESSAGE));
    });
  });
  return new Promise<{
    url: string;
    hits: () => number;
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        hits: () => hits,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

const REQUEST = {
  model: "claude-opus-4-20250101",
  max_tokens: 64,
  messages: [{ role: "user" as const, content: "capital of France?" }],
};

describe("real @anthropic-ai/sdk through createReplayFetch", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-sdk-"));
  });

  it("records a real SDK call, then replays it with the server DOWN", async () => {
    const mock = await startMockAnthropic();

    // RECORD: the actual SDK builds the request, our fetch records it.
    const recClient = new Anthropic({
      apiKey: "sk-ant-FAKE-KEY",
      baseURL: mock.url,
      maxRetries: 0,
      fetch: createReplayFetch({ mode: "record", tapeDir: dir }),
    });
    const recorded = await recClient.messages.create(REQUEST);

    expect(recorded.content[0]).toMatchObject({
      type: "text",
      text: "Paris is the capital of France.",
    });
    expect(mock.hits()).toBe(1);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(1);

    // Take the server down so replay has nowhere to fall back to.
    await mock.close();

    // REPLAY: same request, no server, no key used. Must serve from the tape.
    const repClient = new Anthropic({
      apiKey: "sk-ant-FAKE-KEY",
      baseURL: mock.url,
      maxRetries: 0,
      fetch: createReplayFetch({ mode: "replay", tapeDir: dir }),
    });
    const replayed = await repClient.messages.create(REQUEST);

    expect(replayed.content[0]).toMatchObject({
      text: "Paris is the capital of France.",
    });
    // The server is down and hits never increased — replay touched no network.
    expect(mock.hits()).toBe(1);
  });
});
