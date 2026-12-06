import { describe, expect, it } from "vitest";
import { planResize, shouldCompress } from "@/lib/uploads/compress";

describe("planResize", () => {
  it("shrinks a 12 MP photo to 1600 px on the long edge", () => {
    expect(planResize(4000, 3000)).toEqual({ w: 1600, h: 1200, scale: 0.4 });
    expect(planResize(3000, 4000)).toEqual({ w: 1200, h: 1600, scale: 0.4 });
  });
  it("never upscales", () => {
    expect(planResize(800, 600)).toEqual({ w: 800, h: 600, scale: 1 });
  });
});

describe("shouldCompress", () => {
  it("compresses decodable raster photos only", () => {
    expect(shouldCompress("image/jpeg")).toBe(true);
    expect(shouldCompress("image/png")).toBe(true);
    expect(shouldCompress("image/webp")).toBe(true);
    expect(shouldCompress("image/heic")).toBe(false);
    expect(shouldCompress("application/pdf")).toBe(false);
  });
});
