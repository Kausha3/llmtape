import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createReplayFetch,
  containsClaim,
  doesNotHallucinate,
} from "../src/index.js";

/** A stand-in for a real LLM endpoint that counts how often it's actually hit. */
function fakeLLM(bodyText: string) {
  let calls = 0;
  const fn = (async () => {
    calls++;
    return new Response(bodyText, {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fn, calls: () => calls };
}

const URL = "https://api.example.com/v1/messages";
const INIT = { method: "POST", body: JSON.stringify({ q: "capital of France?" }) };

describe("record → replay round-trip", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "llmtape-"));
  });

  it("records a call to a tape on first run", async () => {
    const llm = fakeLLM(JSON.stringify({ text: "Paris is the capital of France." }));
    const f = createReplayFetch({ mode: "record", tapeDir: dir, fetch: llm.fn });

    const res = await f(URL, INIT);

    expect(await res.text()).toContain("Paris");
    expect(llm.calls()).toBe(1);
    expect(readdirSync(dir).filter((x) => x.endsWith(".json"))).toHaveLength(1);
  });

  it("replays from tape WITHOUT calling the LLM again", async () => {
    const rec = fakeLLM(JSON.stringify({ text: "Paris is the capital of France." }));
    await createReplayFetch({ mode: "record", tapeDir: dir, fetch: rec.fn })(URL, INIT);

    // A fresh interceptor whose underlying fetch must never fire:
    const rep = fakeLLM("THIS SHOULD NEVER BE RETURNED");
    const res = await createReplayFetch({ mode: "replay", tapeDir: dir, fetch: rep.fn })(URL, INIT);

    expect(await res.text()).toContain("Paris"); // came from the tape
    expect(rep.calls()).toBe(0); // the whole point: deterministic, no API hit
  });

  it("throws in replay mode when there is no tape", async () => {
    const llm = fakeLLM("x");
    const replay = createReplayFetch({ mode: "replay", tapeDir: dir, fetch: llm.fn });
    await expect(replay(URL, INIT)).rejects.toThrow(/No tape found/);
  });
});

describe("semantic matchers (v0.1 lexical)", () => {
  it("containsClaim is case-insensitive", () => {
    expect(containsClaim("Paris is the capital.", "paris")).toBe(true);
    expect(containsClaim("Paris is the capital.", "London")).toBe(false);
  });

  it("doesNotHallucinate flags forbidden phrases", () => {
    expect(doesNotHallucinate("The answer is 42.", ["as an AI", "I cannot"])).toBe(true);
    expect(doesNotHallucinate("As an AI language model, I cannot…", ["as an AI"])).toBe(false);
  });
});
