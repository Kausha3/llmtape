# llmtape

Deterministic testing for LLM apps. Record real LLM calls once, replay them
forever, and assert on them semantically — inside the test runner you already
use. No account, no dashboard, no vendor lock-in.

```ts
import { createReplayFetch } from "llmtape";
import Anthropic from "@anthropic-ai/sdk";

// Wrap fetch once. The first run records to __tapes__/; every run after replays.
const client = new Anthropic({ fetch: createReplayFetch() });
```

## Why

LLM responses are non-deterministic and cost money and latency, so most people
either skip testing their AI code, write brittle string-match tests, or take on
a heavy SaaS platform. llmtape is the small, open-source option that lives in
Vitest or Jest.

- Replayed tests never call the API — fast, free, and stable.
- Replay mode needs no API key, so CI holds no secrets.
- It wraps `fetch`, which the Anthropic and OpenAI SDKs both use, so one
  interceptor covers every provider.
- Tapes are pretty-printed JSON. When a prompt or an output changes, it shows up
  in the diff during code review.

## How it works

`createReplayFetch()` returns a `fetch`. Each request gets a stable key from its
method, URL, and body. The first run records the response to
`__tapes__/<key>.json`; later runs serve that tape instead of hitting the
network.

Three modes, set per call or via `LLMTAPE_MODE` / `LLMTAPE_DIR`:

| Mode | Behaviour |
| --- | --- |
| `record` | Always call the API and overwrite the tape. |
| `replay` | Only serve tapes; throw on a miss. Use this in CI. |
| `auto` (default) | Replay a hit, record a miss. |

Credentials are stripped before anything is written: `authorization`,
`x-api-key`, `cookie`, and similar request headers never reach the tape, so a
tape is safe to commit. Response `content-encoding` / `content-length` are
dropped too, since the body is stored decoded.

## Assertions

```ts
import { containsClaim, doesNotHallucinate, matchers } from "llmtape";

// plain functions
expect(containsClaim(answer, "Paris")).toBe(true);
expect(doesNotHallucinate(answer, ["as an AI", "I cannot"])).toBe(true);

// or as Vitest / Jest matchers
expect.extend(matchers);
expect(answer).toContainClaim("Paris");
expect(answer).toNotHallucinate(["as an AI"]);
```

### Similarity matching

`toContainClaim` is a substring check. For reworded answers, match on similarity:

```ts
import { isSimilar } from "llmtape";

// offline, deterministic, overlap-based — no model, no key
expect(answer).toBeSimilarTo("The capital of France is Paris");

// meaning-based — bring any embedder (whose calls can be recorded too)
await isSimilar(answer, "it's Paris", { embed: myEmbedder, threshold: 0.8 });
```

The built-in scorer is token-overlap cosine: it catches reordered and reworded
answers, but not synonyms that share no words (`car` vs `automobile`). Pass
`embed` for true semantic matching. An optional LLM-judge matcher is on the
roadmap.

## Matching requests with volatile fields

By default a request matches on method + URL + body exactly. If your body
carries a nondeterministic field — a random id, a timestamp — drop it from the
match with `ignoreBodyPaths`:

```ts
createReplayFetch({ ignoreBodyPaths: ["request_id", "metadata.timestamp"] });
```

For anything more involved (say, ignoring a query-string parameter), take full
control with `fingerprint`:

```ts
createReplayFetch({
  fingerprint: (req) => ({ method: req.method, url: req.url.split("?")[0], body: req.body }),
});
```

Use the same option in record and replay so the keys line up.

## Cost & latency report

Every tape records how long the call took and what it cost. Turn a directory of
them into a summary:

```ts
import { reportDir } from "llmtape";

const r = reportDir("__tapes__", {
  "claude-opus-4-20250101": { inputPerMTok: 15, outputPerMTok: 75 },
});
// { interactions, latencyMs: { total, average },
//   tokens: { inputTokens, outputTokens }, byModel: {...}, costUsd: 0.0012 }
```

Token usage is read from each recorded response — Anthropic and OpenAI shapes,
including streaming. `costUsd` appears only when you pass a pricing table.

## Limitations (honest ones)

- **Streaming works, but is buffered.** `stream: true` records and replays
  correctly — verified end-to-end against the real Anthropic SDK — and on replay
  you get the full event sequence back through the async iterator. Two caveats:
  in *record* mode the response is read to completion before it's returned, so
  you won't see live token-by-token output while recording; and replayed events
  arrive with no real-time pacing (which is what you want for a fast,
  deterministic test).
- **A request maps to exactly one tape.** Retries of an identical call reuse the
  same recording (usually what you want). Two identical requests that should
  return *different* responses can't be distinguished — in practice LLM
  conversation turns differ by body, so they get separate tapes.
- **Request matching is exact by default.** A nondeterministic body field will
  miss its tape on replay unless you name it in `ignoreBodyPaths` (or handle it
  with `fingerprint`) — see "Matching requests with volatile fields" above.

## Develop

```bash
npm install
npm test        # offline record→replay round-trip, matchers, and adversarial cases
npm run build   # dual ESM + CJS via tsup
```

## License

MIT © Kausha Trivedi
