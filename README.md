# llmtape

**Deterministic testing for LLM apps.** Record real LLM calls once, replay them
forever, and assert on them *semantically* — right inside Vitest or Jest. No
account, no dashboard, no vendor lock-in.

```ts
import { createReplayFetch } from "llmtape";
import Anthropic from "@anthropic-ai/sdk";

// Wrap fetch once. First run records to __tapes__/; every run after replays.
const client = new Anthropic({ fetch: createReplayFetch() });
```

## Why

LLM outputs are non-deterministic and cost money and latency — so most people
either don't test their AI code, write brittle string-match tests, or adopt a
heavy SaaS platform. `llmtape` is the lightweight, open-source option that lives
in the test runner you already use.

- 🎯 **Deterministic** — replayed tests never call the API, so they're fast, free, and stable.
- 🔑 **No secrets in CI** — replay mode needs no API key.
- 🔌 **One interceptor, every provider** — it wraps `fetch`, which the Anthropic and OpenAI SDKs both use.
- 📼 **Git-diffable tapes** — tapes are pretty-printed JSON, so a prompt or output change shows up in code review.

## How it works

`createReplayFetch()` returns a drop-in `fetch`. Each request gets a stable key
(method + url + body); the first run records the response to `__tapes__/<key>.json`,
and later runs replay it instead of hitting the network.

```
  record mode                    replay mode (CI)
  ───────────                    ────────────────
  request ─▶ real API            request ─▶ tape on disk ─▶ response
          └▶ save tape                    (no network, no key, no cost)
```

Three modes: `record` (always hit the API and save), `replay` (only serve tapes;
error on a miss), `auto` (replay a hit, record a miss). Set per call or via
`LLMTAPE_MODE` / `LLMTAPE_DIR`.

## Assertions

```ts
import { containsClaim, doesNotHallucinate, matchers } from "llmtape";

expect(containsClaim(answer, "Paris")).toBe(true);
expect(doesNotHallucinate(answer, ["as an AI", "I cannot"])).toBe(true);

// or as Vitest/Jest matchers:
expect.extend(matchers);
expect(answer).toContainClaim("Paris").toNotHallucinate(["as an AI"]);
```

## Status

**v0.0 — scaffold.** The record/replay core and lexical matchers work and are
tested offline. On the roadmap:

- [ ] Streaming / SSE capture (LLM responses stream — the trickiest bit)
- [ ] Embedding-similarity and optional LLM-judge matchers
- [ ] Cost + latency report from recorded tapes
- [ ] First-class Jest adapter and a `expect.extend` bundle
- [ ] Configurable request normalization (which fields to ignore)

## Develop

```bash
npm install
npm test        # offline record→replay round-trip + matcher tests
npm run build   # dual ESM + CJS via tsup
```

## License

MIT © Kausha Trivedi
