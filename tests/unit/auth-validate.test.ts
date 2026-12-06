import { describe, expect, it } from "vitest";
import { cleanOtp, isValidOtp, normalizeEmail, safeNextPath } from "@/lib/auth-validate";

describe("normalizeEmail", () => {
  it("trims and lowercases", () => expect(normalizeEmail(" A@B.co ")).toBe("a@b.co"));
  it("rejects non-emails", () => {
    expect(normalizeEmail("x")).toBeNull();
    expect(normalizeEmail("a@b")).toBeNull();
    expect(normalizeEmail("a b@c.de")).toBeNull();
    expect(normalizeEmail("")).toBeNull();
  });
});

describe("isValidOtp / cleanOtp", () => {
  it("accepts 6 digits, ignoring spaces (as pasted from email)", () => {
    expect(isValidOtp("123 456")).toBe(true);
    expect(cleanOtp(" 123 456 ")).toBe("123456");
  });
  it("rejects wrong length or non-digits", () => {
    expect(isValidOtp("12345")).toBe(false);
    expect(isValidOtp("1234567")).toBe(false);
    expect(isValidOtp("12a456")).toBe(false);
  });
});

describe("safeNextPath", () => {
  it("keeps in-app paths", () => expect(safeNextPath("/upload?s=1")).toBe("/upload?s=1"));
  it("blocks open redirects", () => {
    expect(safeNextPath("https://evil.com")).toBeNull();
    expect(safeNextPath("//evil.com")).toBeNull();
    expect(safeNextPath("/\\evil.com")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});
