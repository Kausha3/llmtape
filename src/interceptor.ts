import { keyForRequest, TapeStore } from "./tape.js";
import type { Mode, Tape, TapeRequest } from "./types.js";

// Derived from the global fetch so we don't depend on the DOM lib's `RequestInfo`.
type FetchInput = Parameters<typeof fetch>[0];

export interface ReplayFetchOptions {
  /** "record" always hits the network and saves; "replay" only serves tapes;
   *  "auto" replays a hit and records a miss. Defaults to $LLMTAPE_MODE or "auto". */
  mode?: Mode;
  /** Directory tapes live in. Defaults to $LLMTAPE_DIR or "__tapes__". */
  tapeDir?: string;
  /** The underlying fetch to record against. Defaults to global fetch. Injectable for tests. */
  fetch?: typeof fetch;
  /** Injectable clock (for deterministic latency in tests). */
  now?: () => number;
  /** Injectable timestamp string. */
  timestamp?: () => string;
}

function headersToObject(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

async function toTapeRequest(
  input: FetchInput,
  init?: RequestInit,
): Promise<TapeRequest> {
  const req = new Request(input as FetchInput, init);
  const noBody = req.method === "GET" || req.method === "HEAD";
  const body = noBody ? "" : await req.clone().text();
  return {
    method: req.method,
    url: req.url,
    headers: headersToObject(req.headers),
    body,
  };
}

function tapeToResponse(tape: Tape): Response {
  return new Response(tape.response.body, {
    status: tape.response.status,
    headers: tape.response.headers,
  });
}

/**
 * Wrap a fetch so LLM calls are recorded on first run and replayed
 * deterministically afterwards. Pass the returned function anywhere a fetch is
 * accepted — e.g. `new Anthropic({ fetch: replayFetch })`.
 */
export function createReplayFetch(opts: ReplayFetchOptions = {}): typeof fetch {
  const mode: Mode =
    opts.mode ?? (process.env.LLMTAPE_MODE as Mode) ?? "auto";
  const dir = opts.tapeDir ?? process.env.LLMTAPE_DIR ?? "__tapes__";
  const store = new TapeStore(dir);
  const underlying = opts.fetch ?? globalThis.fetch;
  const now = opts.now ?? (() => Date.now());
  const stamp = opts.timestamp ?? (() => new Date(now()).toISOString());

  const replayFetch = async (
    input: FetchInput,
    init?: RequestInit,
  ): Promise<Response> => {
    const tapeReq = await toTapeRequest(input, init);
    const key = keyForRequest(tapeReq);
    const existing = store.load(key);

    if ((mode === "replay" || mode === "auto") && existing) {
      return tapeToResponse(existing);
    }
    if (mode === "replay" && !existing) {
      throw new Error(
        `[llmtape] No tape found in replay mode for ${tapeReq.method} ${tapeReq.url} ` +
          `(key ${key}). Re-run with mode "record" (or LLMTAPE_MODE=record) to capture it.`,
      );
    }

    // record, or an auto-miss that we record on the fly
    const started = now();
    const res = await underlying(input as FetchInput, init);
    const bodyText = await res.clone().text();
    const tape: Tape = {
      key,
      recordedAt: stamp(),
      request: tapeReq,
      response: {
        status: res.status,
        headers: headersToObject(res.headers),
        body: bodyText,
      },
      meta: { latencyMs: now() - started },
    };
    store.save(tape);
    return res;
  };

  return replayFetch as typeof fetch;
}
