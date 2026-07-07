export type Embedder = (text: string) => number[] | Promise<number[]>;

/** Cosine similarity of two equal-length vectors, in [0, 1] for non-negative
 *  inputs. Returns 0 for length mismatch or a zero vector. */
export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

/**
 * Deterministic, offline similarity from token-frequency cosine, in [0, 1].
 * This is OVERLAP-based, not meaning-based: paraphrases that share words score
 * high, but synonyms with no shared tokens ("car" vs "automobile") do not. For
 * true semantic matching, pass a real embedder to `similarity`.
 */
export function lexicalSimilarity(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length === 0 || tb.length === 0) return 0;

  const vocab = new Map<string, number>();
  for (const token of [...ta, ...tb]) {
    if (!vocab.has(token)) vocab.set(token, vocab.size);
  }
  const vectorize = (tokens: string[]): number[] => {
    const v = new Array<number>(vocab.size).fill(0);
    for (const token of tokens) {
      const i = vocab.get(token)!;
      v[i] = (v[i] ?? 0) + 1;
    }
    return v;
  };
  return cosine(vectorize(ta), vectorize(tb));
}

export interface SimilarityOptions {
  /** A real embedding model for meaning-based matching. Its calls can go
   *  through llmtape too, so embeddings get recorded and replay stays free. */
  embed?: Embedder;
}

/** Similarity in [0, 1]. Uses `embed` if given, else the lexical fallback. */
export async function similarity(
  a: string,
  b: string,
  opts: SimilarityOptions = {},
): Promise<number> {
  if (!opts.embed) return lexicalSimilarity(a, b);
  const [va, vb] = await Promise.all([opts.embed(a), opts.embed(b)]);
  return cosine(va, vb);
}

export interface IsSimilarOptions extends SimilarityOptions {
  /** Minimum similarity to count as a match. Defaults to 0.6. */
  threshold?: number;
}

export async function isSimilar(
  text: string,
  expected: string,
  opts: IsSimilarOptions = {},
): Promise<boolean> {
  return (await similarity(text, expected, opts)) >= (opts.threshold ?? 0.6);
}
