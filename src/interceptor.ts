import { keyForRequest, TapeStore } from "./tape.js";
import type { KeyOptions } from "./tape.js";
import type { Mode, Tape, TapeRequest } from "./types.js";

type FetchInput = Parameters<typeof fetch>[0];

// Request headers that would leak credentials if written to a committed tape.
const SENSITIVE_REQUEST_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "openai-api-key",
  "cookie",
]);

// Response headers that describe the encoded wire body. A tape stores the body
// already decoded, so replaying these would make the client try to gunzip or
// re-length plain text.
const WIRE_RESPONSE_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
]);

// The Fetch spec lower-cases header names, so `drop` can match directly.
function headersToObject(h: Headers, drop?: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((value, key) => {
    if (!drop?.has(key)) out[key] = value;
  });
  return out;
}

async function toTapeRequest(input: FetchInput, init?: RequestInit): Promise<TapeRequest> {
  const req = new Request(input as FetchInput, init);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return {
    method: req.method,
    url: req.url,
    headers: headersToObject(req.headers, SENSITIVE_REQUEST_HEADERS),
    body: hasBody ? await req.clone().text() : "",
  };
}

export interface ReplayFetchOptions {
  /** "record" always calls the network and saves; "replay" only serves tapes
   *  and errors on a miss; "auto" replays a hit and records a miss.
   *  Defaults to $LLMTAPE_MODE, else "auto". */
  mode?: Mode;
  /** Where tapes live. Defaults to $LLMTAPE_DIR, else "__tapes__". */
  tapeDir?: string;
  /** The fetch to record against. Defaults to global fetch; injectable for tests. */
  fetch?: typeof fetch;
  /** JSON body dot-paths to ignore when matching, e.g. ["request_id"], so a
   *  nondeterministic field doesn't miss its tape on replay. */
  ignoreBodyPaths?: string[];
  /** Full control over request matching; overrides ignoreBodyPaths. */
  fingerprint?: (req: TapeRequest) => unknown;
}

/**
 * Returns a drop-in `fetch` that records LLM calls on first run and replays them
 * deterministically after. Pass it wherever a fetch is accepted, e.g.
 * `new Anthropic({ fetch: createReplayFetch() })`.
 */
export function createReplayFetch(opts: ReplayFetchOptions = {}): typeof fetch {
  const mode: Mode = opts.mode ?? (process.env.LLMTAPE_MODE as Mode) ?? "auto";
  const store = new TapeStore(opts.tapeDir ?? process.env.LLMTAPE_DIR ?? "__tapes__");
  const underlying = opts.fetch ?? globalThis.fetch;
  const keyOpts: KeyOptions = {
    ignoreBodyPaths: opts.ignoreBodyPaths,
    fingerprint: opts.fingerprint,
  };

  return (async (input: FetchInput, init?: RequestInit): Promise<Response> => {
    const request = await toTapeRequest(input, init);
    const key = keyForRequest(request, keyOpts);
    const cached = store.load(key);

    if (cached && mode !== "record") {
      return new Response(cached.response.body, {
        status: cached.response.status,
        headers: cached.response.headers,
      });
    }
    if (mode === "replay") {
      throw new Error(
        `[llmtape] no tape for ${request.method} ${request.url} (key ${key}). ` +
          `Record it first with mode "record" or LLMTAPE_MODE=record.`,
      );
    }

    const startedAt = Date.now();
    const response = await underlying(input as FetchInput, init);
    const tape: Tape = {
      key,
      recordedAt: new Date().toISOString(),
      request,
      response: {
        status: response.status,
        headers: headersToObject(response.headers, WIRE_RESPONSE_HEADERS),
        body: await response.clone().text(),
      },
      meta: { latencyMs: Date.now() - startedAt },
    };
    store.save(tape);
    return response;
  }) as typeof fetch;
}
