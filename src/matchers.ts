import { lexicalSimilarity } from "./similarity.js";

/**
 * Assertions over LLM output. The lexical ones here are fast, deterministic, and
 * free; for meaning-based matching bring an embedder to `isSimilar`.
 */

export function containsClaim(text: string, claim: string): boolean {
  return text.toLowerCase().includes(claim.toLowerCase());
}

export function doesNotHallucinate(text: string, forbidden: string[]): boolean {
  const t = text.toLowerCase();
  return !forbidden.some((f) => t.includes(f.toLowerCase()));
}

interface MatcherResult {
  pass: boolean;
  message: () => string;
}

/**
 * Vitest/Jest-compatible matchers. Register with:
 *   expect.extend(matchers)
 * then: expect(response).toContainClaim("Paris")
 */
export const matchers = {
  toContainClaim(received: string, claim: string): MatcherResult {
    const pass = containsClaim(received, claim);
    return {
      pass,
      message: () =>
        pass
          ? `expected response NOT to contain claim "${claim}"`
          : `expected response to contain claim "${claim}", got:\n${received}`,
    };
  },
  toNotHallucinate(received: string, forbidden: string[]): MatcherResult {
    const hit = forbidden.find((f) =>
      received.toLowerCase().includes(f.toLowerCase()),
    );
    const pass = hit === undefined;
    return {
      pass,
      message: () =>
        pass
          ? `expected response to mention one of ${JSON.stringify(forbidden)}`
          : `expected response NOT to mention "${hit}", but it did:\n${received}`,
    };
  },
  // Lexical (overlap-based) similarity. For meaning-based matching use the
  // async `isSimilar` with an embedder instead.
  toBeSimilarTo(received: string, expected: string, threshold = 0.6): MatcherResult {
    const score = lexicalSimilarity(received, expected);
    const pass = score >= threshold;
    return {
      pass,
      message: () =>
        `expected similarity ${score.toFixed(2)} to ${pass ? "be below" : "reach"} ` +
        `threshold ${threshold}\n  received: ${received}\n  expected: ${expected}`,
    };
  },
};
