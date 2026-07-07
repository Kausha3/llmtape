import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReplayFetch, keyForRequest } from "../src/index.js";
import type { TapeRequest } from "../src/index.js";

function once(body: string) {
  let calls = 0;
  const fn = (async () => {
    calls++;
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  return { fn, calls: () => calls };
}

const URL = "https://api.anthropic.com/v1/messages";
const post = (obj: unknown) => ({ method: "POST", body: JSON.stringify(obj) });

describe("request normalization", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-n-"));
  });

  it("ignoreBodyPaths lets a volatile field change without breaking replay", async () => {
    const rec = once('{"answer":"Paris"}');
    await createReplayFetch({
      mode: "record",
      tapeDir: dir,
      fetch: rec.fn,
      ignoreBodyPaths: ["request_id"],
    })(URL, post({ q: "capital?", request_id: "abc-111" }));

    const rep = once("SHOULD NOT BE CALLED");
    const res = await createReplayFetch({
      mode: "replay",
      tapeDir: dir,
      fetch: rep.fn,
      ignoreBodyPaths: ["request_id"],
    })(URL, post({ q: "capital?", request_id: "xyz-999" })); // different id

    expect(await res.text()).toContain("Paris");
    expect(rep.calls()).toBe(0);
  });

  it("CONTROL: without ignoreBodyPaths the volatile field breaks the match", async () => {
    const rec = once('{"answer":"Paris"}');
    await createReplayFetch({ mode: "record", tapeDir: dir, fetch: rec.fn })(
      URL,
      post({ q: "capital?", request_id: "abc-111" }),
    );

    const replay = createReplayFetch({ mode: "replay", tapeDir: dir, fetch: once("x").fn });
    await expect(replay(URL, post({ q: "capital?", request_id: "xyz-999" }))).rejects.toThrow(
      /no tape/i,
    );
  });

  it("does NOT over-match: a meaningful body difference still misses", async () => {
    const a = keyForRequest(
      { method: "POST", url: URL, body: JSON.stringify({ q: "capital of France?", nonce: 1 }) },
      { ignoreBodyPaths: ["nonce"] },
    );
    const b = keyForRequest(
      { method: "POST", url: URL, body: JSON.stringify({ q: "capital of Spain?", nonce: 2 }) },
      { ignoreBodyPaths: ["nonce"] },
    );
    expect(a).not.toBe(b); // the question differs — must not collide
  });

  it("supports nested dot-paths", () => {
    const a = keyForRequest(
      { method: "POST", url: URL, body: JSON.stringify({ q: "x", meta: { ts: 1, keep: "y" } }) },
      { ignoreBodyPaths: ["meta.ts"] },
    );
    const b = keyForRequest(
      { method: "POST", url: URL, body: JSON.stringify({ q: "x", meta: { ts: 999, keep: "y" } }) },
      { ignoreBodyPaths: ["meta.ts"] },
    );
    expect(a).toBe(b);
  });

  it("fingerprint hook overrides matching entirely (e.g. ignore query string)", () => {
    const fp = (r: TapeRequest) => ({ method: r.method, url: r.url.split("?")[0] });
    const a = keyForRequest({ method: "GET", url: "https://x/y?nonce=1", body: "" }, { fingerprint: fp });
    const b = keyForRequest({ method: "GET", url: "https://x/y?nonce=2", body: "" }, { fingerprint: fp });
    expect(a).toBe(b);
  });

  it("leaves a non-JSON body untouched instead of crashing", () => {
    const k = keyForRequest(
      { method: "POST", url: URL, body: "not json {{{" },
      { ignoreBodyPaths: ["x"] },
    );
    expect(k).toMatch(/^[0-9a-f]{16}$/);
  });

  it("is byte-exact when no options are given (unchanged default)", () => {
    const withEmptyOpts = keyForRequest({ method: "POST", url: URL, body: '{"a":1}' }, {});
    const bare = keyForRequest({ method: "POST", url: URL, body: '{"a":1}' });
    expect(withEmptyOpts).toBe(bare);
  });
});
