# Testing LLM apps is broken. I built a small tool to fix it — then tried hard to break it.

LLM outputs are non-deterministic and cost money and latency. So testing code that calls an LLM is a mess: most people skip it, write brittle string-match assertions, or adopt a heavy SaaS platform. I wanted something that just lives in the test runner I already use. So I built **llmtape** — and the part I want to write about isn't the feature list, it's what happened when I tried to break my own tool.

## What it does

Record real LLM calls once, replay them deterministically in CI, and assert on them semantically. You wrap `fetch` and forget about it:

```ts
import { createReplayFetch } from "llmtape";
import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ fetch: createReplayFetch() });
```

The first run records each call to `__tapes__/<key>.json`. Every run after replays from disk — no network, no API key, no cost, fully deterministic.

## Three design decisions

**Wrap `fetch`, not the SDK.** The Anthropic and OpenAI SDKs both accept a custom `fetch`, so a single fetch-level interceptor covers every provider. No per-SDK adapters.

**Tapes are git-diffable JSON.** When a prompt or a model's output changes, it shows up in the diff during code review — you *see* the regression instead of guessing.

**Offline by default.** The built-in similarity matcher is deterministic token-overlap cosine — no model, no key. Because a testing tool that calls an embedding API to run your assertions reintroduces the exact cost and nondeterminism you were trying to escape. If you want true semantic matching, you bring an embedder; its calls can go through llmtape too, so even semantic assertions stay deterministic in replay.

## The part I'm actually proud of: I tried to break it

A passing happy-path test proves almost nothing. So I wrote adversarial tests aimed at the things that bite real users. Two real bugs fell out — one serious:

- **The recorder was writing my API key into the tape file.** The `authorization` and `x-api-key` headers went straight into the JSON. Since the entire pitch is "commit your tapes to git," this would commit secrets to a public repo. Fixed: credential headers are redacted before anything touches disk, and there's a test that reads a recorded tape back and asserts the key isn't in it.

- **Replay re-served `content-encoding: gzip` on a body I'd already decoded.** The real SDK would try to gunzip plain text and throw. Fixed: wire headers are dropped at record time, so a tape is truthful about what it will serve.

And I caught myself in a lie. I'd written in the README that "streaming isn't replayed as a stream yet." Then I actually tested it — a real `@anthropic-ai/sdk` call with `stream: true`, recorded, then replayed with the mock server shut down. It worked: the SDK reconstructed the full event stream from the tape, zero network hits. The limitation I'd documented was an unverified guess. I deleted it and wrote down what actually happens.

## It's verified against the real SDK, not just fakes

The integration tests run the actual `@anthropic-ai/sdk` through `createReplayFetch` — record a call, shut the server down, replay, assert the SDK still gets its response with no network. Streaming and non-streaming both. That's the difference between "should work" and "I watched it work."

## Honest limitations (named, not hidden)

- The default similarity matcher is overlap-based, not meaning-based — synonyms with no shared words (`car` vs `automobile`) score low. There's a test that asserts exactly this weakness, and another that shows a pluggable embedder fixing it.
- Request matching is exact by default; a nondeterministic body field needs `ignoreBodyPaths`.
- In record mode the response is buffered before it's returned, so you don't see live token streaming *while recording* (you do on replay).

## Try it

It's MIT, zero runtime dependencies, and reproducible offline in one command:

```bash
git clone https://github.com/Kausha3/llmtape && cd llmtape
npm install && npm test
```

If you build with LLMs and your test suite is either nonexistent or flaky, this is for you. The whole thing is small enough to read in one sitting — start with `src/interceptor.ts`.

*[github.com/Kausha3/llmtape](https://github.com/Kausha3/llmtape)*
