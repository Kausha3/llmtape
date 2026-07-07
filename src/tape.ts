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

/**
 * A stable fingerprint for a request. v0.0 hashes method + url + body; volatile
 * fields (auth headers, timestamps) are intentionally excluded so the same
 * logical call always maps to the same tape.
 */
export function keyForRequest(req: TapeRequest): string {
  const canonical = JSON.stringify({
    method: (req.method || "GET").toUpperCase(),
    url: req.url,
    body: req.body ?? "",
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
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
