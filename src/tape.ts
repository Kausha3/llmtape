import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Tape, TapeRequest } from "./types.js";

export interface KeyOptions {
  /** Dot-paths removed from a JSON request body before hashing, so a
   *  nondeterministic field (a random id, a timestamp) doesn't break matching.
   *  e.g. ["request_id", "metadata.timestamp"]. */
  ignoreBodyPaths?: string[];
  /** Full control over what identifies a request. Overrides ignoreBodyPaths. */
  fingerprint?: (req: TapeRequest) => unknown;
}

/**
 * A stable fingerprint for a request. By default it hashes method + url + body
 * exactly (credential headers are never part of it). Pass `ignoreBodyPaths` to
 * drop volatile JSON fields, or `fingerprint` to define matching yourself.
 */
export function keyForRequest(req: TapeRequest, opts: KeyOptions = {}): string {
  const basis = opts.fingerprint
    ? opts.fingerprint(req)
    : {
        method: (req.method || "GET").toUpperCase(),
        url: req.url,
        body: normalizeBody(req.body ?? "", opts.ignoreBodyPaths),
      };
  return createHash("sha256").update(JSON.stringify(basis)).digest("hex").slice(0, 16);
}

function normalizeBody(body: string, ignorePaths?: string[]): string {
  if (!body || !ignorePaths || ignorePaths.length === 0) return body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body; // non-JSON body: nothing to strip, match it as-is
  }
  for (const path of ignorePaths) removePath(parsed, path.split("."));
  return JSON.stringify(parsed);
}

function removePath(node: unknown, parts: string[]): void {
  const [head, ...rest] = parts;
  if (head === undefined || node === null || typeof node !== "object") return;
  const record = node as Record<string, unknown>;
  if (rest.length === 0) {
    delete record[head];
  } else {
    removePath(record[head], rest);
  }
}

/** Reads and writes tapes as one JSON file per request under `dir`. */
export class TapeStore {
  constructor(private readonly dir: string) {}

  private pathFor(key: string): string {
    return join(this.dir, `${key}.json`);
  }

  has(key: string): boolean {
    return existsSync(this.pathFor(key));
  }

  load(key: string): Tape | null {
    const p = this.pathFor(key);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, "utf8")) as Tape;
  }

  save(tape: Tape): void {
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    // Pretty-printed + trailing newline: a tape is meant to be read in a diff.
    writeFileSync(this.pathFor(tape.key), JSON.stringify(tape, null, 2) + "\n", "utf8");
  }

  all(): Tape[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(this.dir, f), "utf8")) as Tape);
  }
}
