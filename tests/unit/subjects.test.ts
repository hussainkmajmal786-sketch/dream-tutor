import { describe, expect, it } from "vitest";
import { diffSelection } from "@/lib/subjects";

const allowed = ["a", "b", "c"];

describe("diffSelection", () => {
  it("computes adds and removes", () => {
    expect(diffSelection(["a", "b"], ["b", "c"], allowed)).toEqual({ add: ["c"], remove: ["a"] });
  });
  it("ignores unknown ids (tampered form)", () => {
    expect(diffSelection([], ["a", "zzz"], allowed)).toEqual({ add: ["a"], remove: [] });
  });
  it("collapses duplicates", () => {
    expect(diffSelection([], ["a", "a", "b"], allowed)).toEqual({ add: ["a", "b"], remove: [] });
  });
  it("empty next removes everything", () => {
    expect(diffSelection(["a", "c"], [], allowed)).toEqual({ add: [], remove: ["a", "c"] });
  });
  it("no change is a no-op", () => {
    expect(diffSelection(["a"], ["a"], allowed)).toEqual({ add: [], remove: [] });
  });
});
