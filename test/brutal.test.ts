import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReplayFetch } from "../src/index.js";

function respond(body: string, headers: Record<string, string> = {}) {
  let calls = 0;
  const fn = (async () => {
    calls++;
    return new Response(body, { status: 200, headers });
  }) as typeof fetch;
  return { fn, calls: () => calls };
}

function readOnlyTape(dir: string): string {
  const file = readdirSync(dir).find((f) => f.endsWith(".json"))!;
  return readFileSync(join(dir, file), "utf8");
}

describe("brutal: secrets must never touch disk", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-b-"));
  });

  it("never writes the API key into a tape", async () => {
    const llm = respond(JSON.stringify({ ok: true }));
    const f = createReplayFetch({ mode: "record", tapeDir: dir, fetch: llm.fn });
    await f("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": "sk-secret-DEADBEEF",
        authorization: "Bearer sk-secret-DEADBEEF",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: "claude", messages: [] }),
    });
    const raw = readOnlyTape(dir);
    expect(raw).not.toContain("sk-secret-DEADBEEF");
    expect(raw).toContain("application/json"); // safe headers still kept
  });
});

describe("brutal: replay must not corrupt the response", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-b-"));
  });

  it("drops content-encoding/length (the stored body is already decoded)", async () => {
    const rec = respond(JSON.stringify({ text: "hi" }), {
      "content-type": "application/json",
      "content-encoding": "gzip",
      "content-length": "9999",
    });
    await createReplayFetch({ mode: "record", tapeDir: dir, fetch: rec.fn })(
      "https://x/y",
      { method: "POST", body: "{}" },
    );
    const res = await createReplayFetch({
      mode: "replay",
      tapeDir: dir,
      fetch: respond("nope").fn,
    })("https://x/y", { method: "POST", body: "{}" });

    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("content-length")).toBeNull();
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ text: "hi" });
  });
});

describe("brutal: request shapes", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-b-"));
  });

  it("handles a GET with no body", async () => {
    const rec = respond(JSON.stringify({ models: [] }));
    const res = await createReplayFetch({ mode: "record", tapeDir: dir, fetch: rec.fn })(
      "https://api.openai.com/v1/models",
      { method: "GET" },
    );
    expect((await res.json()).models).toEqual([]);
  });

  it("distinguishes conversation turns (different body, same URL)", async () => {
    await createReplayFetch({ mode: "record", tapeDir: dir, fetch: respond('{"turn":1}').fn })(
      "https://x/chat",
      { method: "POST", body: JSON.stringify({ messages: ["hi"] }) },
    );
    await createReplayFetch({ mode: "record", tapeDir: dir, fetch: respond('{"turn":2}').fn })(
      "https://x/chat",
      { method: "POST", body: JSON.stringify({ messages: ["hi", "there"] }) },
    );
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(2);
  });

  it("preserves a non-200 status on replay", async () => {
    const err = (async () =>
      new Response('{"error":"rate_limited"}', { status: 429 })) as typeof fetch;
    await createReplayFetch({ mode: "record", tapeDir: dir, fetch: err })("https://x/z", {
      method: "POST",
      body: "{}",
    });
    const res = await createReplayFetch({ mode: "replay", tapeDir: dir, fetch: respond("x").fn })(
      "https://x/z",
      { method: "POST", body: "{}" },
    );
    expect(res.status).toBe(429);
  });
});
