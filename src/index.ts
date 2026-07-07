export { createReplayFetch } from "./interceptor.js";
export type { ReplayFetchOptions } from "./interceptor.js";
export { TapeStore, keyForRequest } from "./tape.js";
export type { KeyOptions } from "./tape.js";
export type { Mode, Tape, TapeRequest, TapeResponse } from "./types.js";
export { containsClaim, doesNotHallucinate, matchers } from "./matchers.js";
export { cosine, lexicalSimilarity, similarity, isSimilar } from "./similarity.js";
export type { Embedder, SimilarityOptions, IsSimilarOptions } from "./similarity.js";
