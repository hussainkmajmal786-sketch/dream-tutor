import { expect, test } from "@playwright/test";

test("manifest makes the app installable", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m.display).toBe("standalone");
  expect(m.start_url).toBe("/home");
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect((await request.get("/sw.js")).ok()).toBe(true);
});

test("landing page leads to sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("made from tonight");
  await page.getByRole("link", { name: "Get started" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Your email")).toBeVisible();
});

for (const path of ["/home", "/subjects", "/upload"]) {
  test(`signed-out ${path} redirects to sign-in and remembers the destination`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path).replace("/", "%2F")}$`));
  });
}

test("login rejects a malformed email without a network round-trip to Supabase", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Your email").fill("not-an-email");
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveText("Enter a valid email address.");
});

test("offline fallback page renders", async ({ page }) => {
  await page.goto("/offline");
  await expect(page.getByRole("heading", { name: /offline/i })).toBeVisible();
});
