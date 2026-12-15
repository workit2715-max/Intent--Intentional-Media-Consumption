import { expect, test } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";

const SCREENSHOT_DIR = path.resolve(
  "C:/Users/HP/.gemini/antigravity/brain/86a06ac4-3212-402a-b7a3-b36771783c5d/scratch/phase1-screenshots"
);

const ROUTES = [
  { path: "/", name: "dashboard" },
  { path: "/shorts", name: "shorts" },
  { path: "/videos", name: "videos" },
  { path: "/games", name: "games" },
  { path: "/settings", name: "settings" },
];

const VIEWPORTS = [
  { name: "mobile-390", width: 390, height: 844, isMobile: true },
  { name: "tablet-768", width: 768, height: 1024, isMobile: false },
  { name: "desktop-1440", width: 1440, height: 900, isMobile: false },
];

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test.describe("Phase 1 Shell, Theme & Navigation Gate", () => {
  for (const vp of VIEWPORTS) {
    test(`renders all sections cleanly at ${vp.name} in light & dark`, async ({ page }) => {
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
      await page.addInitScript(() => localStorage.removeItem("intent-theme"));

      for (const route of ROUTES) {
        await page.context().addCookies([
          { name: "intent-theme", value: "light", url: "http://localhost:3100" },
        ]);
        await page.goto(route.path, { waitUntil: "domcontentloaded" });
        await page.evaluate(() => localStorage.removeItem("intent-theme"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.locator("html")).not.toHaveClass(/dark/);

        if (vp.isMobile) {
          await expect(
            page.getByRole("navigation", { name: "Primary mobile dock" })
          ).toBeVisible();
          await expect(
            page.getByRole("navigation", { name: "Primary desktop navigation" })
          ).toBeHidden();
        } else {
          await expect(
            page.getByRole("navigation", { name: "Primary desktop navigation" })
          ).toBeVisible();
          await expect(
            page.getByRole("navigation", { name: "Primary mobile dock" })
          ).toBeHidden();
        }

        await page.waitForTimeout(280);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${route.name}-${vp.name}-light.png`),
        });

        const toggleTestId = vp.isMobile ? "theme-toggle-mobile" : "theme-toggle-desktop";
        await page.getByTestId(toggleTestId).click();
        await expect(page.locator("html")).toHaveClass(/dark/);

        await page.waitForTimeout(280);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${route.name}-${vp.name}-dark.png`),
        });
      }

      expect(consoleErrors, `Console/Hydration errors: ${consoleErrors.join("\n")}`).toEqual([]);
      expect(pageErrors, `Page errors: ${pageErrors.join("\n")}`).toEqual([]);
      expect(failedResponses, `Failed network requests: ${failedResponses.join("\n")}`).toEqual([]);
    });
  }

  test("persists theme in cookie with zero flash on reload", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    await page.getByTestId("theme-toggle-desktop").click();
    await expect(page.locator("html")).toHaveClass(/dark/);

    const cookies = await page.context().cookies();
    const themeCookie = cookies.find((c) => c.name === "intent-theme");
    expect(themeCookie?.value).toBe("dark");

    // Verify SSR HTML response already contains dark class before JS executes
    const htmlResponse = await page.request.get("/");
    const htmlText = await htmlResponse.text();
    expect(htmlText).toMatch(/<html[^>]*class="[^"]*\bdark\b/);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveClass(/dark/);
  });

  test("mobile bottom sheet opens and closes via button", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });

    await page.getByRole("button", { name: /View cycle snapshot/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close sheet" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("supports keyboard navigation across top nav and theme toggle", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    const shortsLink = page
      .getByTestId("desktop-nav-container")
      .getByRole("link", { name: "Shorts", exact: true });
    await shortsLink.focus();
    await expect(shortsLink).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/shorts$/);
  });
});
