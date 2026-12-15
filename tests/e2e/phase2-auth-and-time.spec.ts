import { expect, test } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";

const SCREENSHOT_DIR = path.resolve(
  "C:/Users/HP/.gemini/antigravity/brain/86a06ac4-3212-402a-b7a3-b36771783c5d/scratch/phase2-screenshots"
);

const VIEWPORTS = [
  { name: "mobile-390", width: 390, height: 844 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1440", width: 1440, height: 900 },
];

test.use({ storageState: { cookies: [], origins: [] } });

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test.describe("Phase 2 Auth, Middleware Redirects & Time Sync Gate", () => {
  test("unauthenticated visitors redirect from protected routes to /login", async ({ page }) => {
    for (const protectedPath of ["/", "/shorts", "/videos", "/games", "/settings"]) {
      await page.context().clearCookies();
      await page.goto(protectedPath, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(protectedPath)}`));
      await expect(page.getByRole("heading", { name: "Sign in to Intent" })).toBeVisible();
    }
  });

  test("/login shows Google sign-in as primary and hides magic-link form behind secondary toggle", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login", { waitUntil: "domcontentloaded" });

    await expect(page.getByText("Sign in to your account")).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Google/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Use an email link instead/i })).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Send magic link/i })).toHaveCount(0);
  });

  test("GET /api/time returns authoritative server timestamp", async ({ request }) => {
    const res = await request.get("/api/time");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { serverNowMs: number; serverNowIso: string };
    expect(typeof body.serverNowIso).toBe("string");
    expect(typeof body.serverNowMs).toBe("number");
    expect(Number.isFinite(body.serverNowMs)).toBe(true);
    expect(Math.abs(Date.now() - body.serverNowMs)).toBeLessThan(60_000);
  });

  for (const vp of VIEWPORTS) {
    test(`/login renders cleanly at ${vp.name} in light & dark with 0 errors`, async ({ page }) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedResponses: string[] = [];

      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.text().toLowerCase().includes("hydration")) {
          consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
        }
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));
      page.on("response", (res) => {
        if (res.status() >= 400) {
          failedResponses.push(`${res.status()} ${res.url()}`);
        }
      });

      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.context().clearCookies();

      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => localStorage.removeItem("intent-theme"));
      await expect(page.locator("html")).not.toHaveClass(/dark/);
      await page.waitForTimeout(280);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `login-${vp.name}-light.png`),
      });

      await page.getByTestId("theme-toggle-desktop").click();
      await expect(page.locator("html")).toHaveClass(/dark/);
      await page.waitForTimeout(280);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `login-${vp.name}-dark.png`),
      });

      // Confirm SSR dark class from cookie on /login with zero flash
      const htmlResponse = await page.request.get("/login");
      const htmlText = await htmlResponse.text();
      expect(htmlText).toMatch(/<html[^>]*class="[^"]*\bdark\b/);

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveClass(/dark/);

      expect(consoleErrors, `Console/Hydration errors: ${consoleErrors.join("\n")}`).toEqual([]);
      expect(pageErrors, `Page errors: ${pageErrors.join("\n")}`).toEqual([]);
      expect(failedResponses, `Failed network requests: ${failedResponses.join("\n")}`).toEqual([]);
    });
  }
});
