import { describe, it, expect } from "vitest";
import { matchers } from "../src/index.js";

// Verify the documented `expect.extend(matchers)` path actually works, not just
// the underlying plain functions.
expect.extend(matchers);

describe("matchers integrate with expect.extend", () => {
  it("toContainClaim passes and negates", () => {
    expect("Paris is the capital of France.").toContainClaim("Paris");
    expect("Paris is the capital of France.").not.toContainClaim("London");
  });

  it("toNotHallucinate passes and negates", () => {
    expect("The answer is 42.").toNotHallucinate(["as an AI", "I cannot"]);
    expect("As an AI language model, I cannot.").not.toNotHallucinate(["as an AI"]);
  });
});
