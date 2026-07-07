/** How the interceptor behaves for a given request. */
export type Mode = "record" | "replay" | "auto";

export interface TapeRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface TapeResponse {
  status: number;
  headers?: Record<string, string>;
  body: string;
}

/**
 * A single recorded request/response pair. Written to disk as pretty-printed
 * JSON so tapes are human-readable and show up in code review when a prompt
 * or an LLM's output changes.
 */
export interface Tape {
  key: string;
  recordedAt: string;
  request: TapeRequest;
  response: TapeResponse;
  meta?: {
    latencyMs?: number;
  };
}
