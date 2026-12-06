import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { readSignInCode, SUPABASE_URL } from "./helpers";

// Full journey against a real local Supabase. Run with: E2E_SUPABASE=1 npm run test:e2e
test.skip(!process.env.E2E_SUPABASE, "needs a local Supabase stack (E2E_SUPABASE=1)");

const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

test("new student signs in with a code, picks subjects, uploads a 12 MP photo privately", async ({ page }, info) => {
  test.setTimeout(120_000);
  const email = `student-${Date.now()}@example.com`;

  // 12 MP JPEG, as a phone camera would produce, with a Malayalam filename.
  // (Passed as an in-memory file: Playwright silently drops files whose *disk path*
  // contains Malayalam characters, but the browser-side name is what we test.)
  const dir = info.outputPath("fixtures");
  mkdirSync(dir, { recursive: true });
  const diskPath = join(dir, "photo-12mp.jpg");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=4000x3000", "-frames:v", "1", "-q:v", "2", diskPath]);
  const buffer = readFileSync(diskPath);
  const photo = { name: "കുറിപ്പ് 1.jpg", mimeType: "image/jpeg", buffer };
  const originalBytes = buffer.length;

  // Sign in with an emailed code (new account)
  await page.goto("/home");
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Your email").fill(email);
  const sentAt = Date.now();
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  const code = await readSignInCode(email, sentAt);
  await page.getByLabel("6-digit code").fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await page.getByRole("button", { name: "Sign in" }).click();

  // First sign-in → subject picker
  await expect(page).toHaveURL(/\/subjects\?welcome=1/);
  await page.getByRole("button", { name: "Save and upload notes" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Pick at least one subject");
  await page.getByLabel(/Microcontrollers/).check();
  await page.getByLabel(/Mathematics for Electrical Science/).check();
  await page.getByLabel("Malayalam–English mix").check();
  await page.getByRole("button", { name: "Save and upload notes" }).click();

  // Upload
  await expect(page).toHaveURL(/\/upload$/);
  await page.getByLabel("Subject").selectOption({ label: "Microcontrollers" });
  await page.locator('input[type="file"]').setInputFiles(photo);
  await page.getByRole("button", { name: "Upload 1 file" }).click();
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status")).toContainText("1 file uploaded");

  // Home shows it
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByText("Waiting to be read")).toBeVisible();
  await expect(page.getByText("Microcontrollers").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("home-after-upload.png") });

  // Server-side truth (service role): row uploaded, ingest job queued, photo shrunk, language saved.
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: user } = await admin.from("profiles").select("id, language_pref").order("created_at", { ascending: false }).limit(1).single();
  expect(user!.language_pref).toBe("ml-en");
  const { data: up } = await admin.from("uploads").select("*").eq("user_id", user!.id).single();
  expect(up!.status).toBe("uploaded");
  expect(up!.original_name).toBe("കുറിപ്പ് 1.jpg");
  expect(up!.storage_path).toMatch(new RegExp(`^${user!.id}/${up!.id}/[a-z0-9-]+\\.jpg$`));
  expect(up!.size_bytes).toBeLessThan(originalBytes);
  const { data: jobs } = await admin.from("jobs").select("kind").eq("payload->>upload_id", up!.id);
  expect(jobs).toEqual([{ kind: "ingest_upload" }]);

  // Another student cannot download or list it through the real Storage API.
  const other = `other-${Date.now()}@example.com`;
  const sb = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  const t = Date.now();
  await sb.auth.signInWithOtp({ email: other });
  const { error: verifyErr } = await sb.auth.verifyOtp({ email: other, token: await readSignInCode(other, t), type: "email" });
  expect(verifyErr).toBeNull();
  const { data: blob } = await sb.storage.from("notes").download(up!.storage_path);
  expect(blob).toBeNull();
  const { data: listed } = await sb.storage.from("notes").list(user!.id);
  expect(listed ?? []).toEqual([]);
  const { data: rows } = await sb.from("uploads").select("id");
  expect(rows).toEqual([]);
});
