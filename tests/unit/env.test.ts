import { afterEach, describe, expect, it, vi } from "vitest";
import { publicEnv } from "@/lib/env";

describe("publicEnv", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("throws naming the missing variable", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    expect(() => publicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("returns both values when set", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    expect(publicEnv()).toEqual({ supabaseUrl: "https://x.supabase.co", supabaseAnonKey: "anon" });
  });
});
