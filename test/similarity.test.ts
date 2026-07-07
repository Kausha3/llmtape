import { describe, it, expect } from "vitest";
import {
  cosine,
  lexicalSimilarity,
  similarity,
  isSimilar,
  matchers,
  type Embedder,
} from "../src/index.js";

expect.extend(matchers);

describe("cosine", () => {
  it("is 1 for identical, 0 for orthogonal, 0 for length mismatch", () => {
    expect(cosine([1, 2, 3], [1, 2, 3])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1, 0, 0], [1, 0])).toBe(0);
  });
});

describe("lexicalSimilarity (overlap-based, offline default)", () => {
  it("scores identical text at 1", () => {
    expect(lexicalSimilarity("Paris is the capital", "Paris is the capital")).toBeCloseTo(1);
  });

  it("scores a word-order paraphrase highly", () => {
    // same words, reordered — containsClaim (substring) would miss this
    const s = lexicalSimilarity(
      "The capital of France is Paris",
      "Paris is the capital of France",
    );
    expect(s).toBeGreaterThan(0.9);
  });

  it("scores unrelated sentences low", () => {
    expect(lexicalSimilarity("Paris is the capital of France", "I like turtles")).toBeLessThan(0.2);
  });

  it("HONEST LIMITATION: synonyms with no shared tokens score low", () => {
    // "car" and "automobile" mean the same thing but share no words, so the
    // lexical default cannot see it. This is why `embed` exists.
    expect(lexicalSimilarity("I drive a car", "I operate an automobile")).toBeLessThan(0.4);
  });
});

describe("similarity with a pluggable embedder", () => {
  // A toy embedder that maps car-words and dog-words to concept vectors — the
  // escape hatch that gives true meaning-based matching.
  const concept: Embedder = (text) => {
    const t = text.toLowerCase();
    const car = /\b(car|automobile|vehicle)\b/.test(t) ? 1 : 0;
    const dog = /\b(dog|hound|puppy)\b/.test(t) ? 1 : 0;
    return [car, dog];
  };

  it("matches synonyms that the lexical fallback misses", async () => {
    expect(await isSimilar("I drive a car", "I operate an automobile", { embed: concept })).toBe(
      true,
    );
  });

  it("still separates different meanings", async () => {
    expect(await similarity("a fast car", "a loud dog", { embed: concept })).toBe(0);
  });

  it("falls back to lexical when no embedder is given", async () => {
    const withEmbed = await similarity("hello world", "hello world");
    expect(withEmbed).toBeCloseTo(lexicalSimilarity("hello world", "hello world"));
  });

  it("respects the threshold", async () => {
    expect(await isSimilar("nearly the same words here", "the same words", { threshold: 0.9 })).toBe(
      false,
    );
  });
});

describe("toBeSimilarTo matcher", () => {
  it("passes a paraphrase and fails an unrelated string", () => {
    expect("Paris is the capital of France").toBeSimilarTo("The capital of France is Paris");
    expect("Paris is the capital of France").not.toBeSimilarTo("I like turtles");
  });
});
