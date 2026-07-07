import { TapeStore } from "./tape.js";
import type { Tape } from "./types.js";

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
}

export interface Pricing {
  /** USD per million input / output tokens, keyed by model id. */
  [model: string]: { inputPerMTok: number; outputPerMTok: number };
}

export interface Report {
  interactions: number;
  latencyMs: { total: number; average: number };
  tokens: UsageTotals;
  byModel: Record<string, UsageTotals & { interactions: number }>;
  /** Present only when a pricing table is supplied. */
  costUsd?: number;
}

interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
}

function normalizeUsage(u: RawUsage | undefined): UsageTotals | null {
  if (!u) return null;
  const input = u.input_tokens ?? u.prompt_tokens;
  const output = u.output_tokens ?? u.completion_tokens;
  if (typeof input !== "number" && typeof output !== "number") return null;
  return { inputTokens: input ?? 0, outputTokens: output ?? 0 };
}

function usageFromJson(body: string): UsageTotals | null {
  try {
    const parsed = JSON.parse(body) as { usage?: RawUsage };
    return normalizeUsage(parsed.usage);
  } catch {
    return null;
  }
}

// Streaming responses carry usage across SSE events: input at message_start,
// output at message_delta. Scan every data: line and keep the latest values.
function usageFromSse(body: string): UsageTotals | null {
  let input = 0;
  let output = 0;
  let found = false;
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const event = JSON.parse(payload) as { usage?: RawUsage; message?: { usage?: RawUsage } };
      const u = normalizeUsage(event.usage) ?? normalizeUsage(event.message?.usage);
      if (u) {
        if (u.inputTokens) input = u.inputTokens;
        if (u.outputTokens) output = u.outputTokens;
        found = true;
      }
    } catch {
      // ignore a malformed event line
    }
  }
  return found ? { inputTokens: input, outputTokens: output } : null;
}

function tapeUsage(tape: Tape): UsageTotals | null {
  const contentType = tape.response.headers?.["content-type"] ?? "";
  if (contentType.includes("event-stream")) return usageFromSse(tape.response.body);
  return usageFromJson(tape.response.body) ?? usageFromSse(tape.response.body);
}

function tapeModel(tape: Tape): string {
  try {
    const body = JSON.parse(tape.request.body ?? "") as { model?: string };
    return body.model ?? "unknown";
  } catch {
    return "unknown";
  }
}

/** Aggregate a set of tapes into token, latency, and (optionally) cost totals. */
export function report(tapes: Tape[], pricing?: Pricing): Report {
  const byModel: Report["byModel"] = {};
  let totalLatency = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;

  for (const tape of tapes) {
    totalLatency += tape.meta?.latencyMs ?? 0;

    const usage = tapeUsage(tape);
    const model = tapeModel(tape);
    const bucket = (byModel[model] ??= { inputTokens: 0, outputTokens: 0, interactions: 0 });
    bucket.interactions += 1;

    if (usage) {
      inputTokens += usage.inputTokens;
      outputTokens += usage.outputTokens;
      bucket.inputTokens += usage.inputTokens;
      bucket.outputTokens += usage.outputTokens;

      const price = pricing?.[model];
      if (price) {
        costUsd +=
          (usage.inputTokens / 1_000_000) * price.inputPerMTok +
          (usage.outputTokens / 1_000_000) * price.outputPerMTok;
      }
    }
  }

  const result: Report = {
    interactions: tapes.length,
    latencyMs: {
      total: totalLatency,
      average: tapes.length ? totalLatency / tapes.length : 0,
    },
    tokens: { inputTokens, outputTokens },
    byModel,
  };
  if (pricing) result.costUsd = costUsd;
  return result;
}

/** Convenience: report over every tape in a directory. */
export function reportDir(dir: string, pricing?: Pricing): Report {
  return report(new TapeStore(dir).all(), pricing);
}
