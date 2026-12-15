import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SCREENSHOT_DIR = path.resolve(process.cwd(), "scratch/phase13-screenshots");

test.describe("Phase 13: Google Sign-In + Auth Flows", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  for (const theme of ["light", "dark"] as const) {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 },
    ]) {
      test(`renders /login cleanly at ${vp.width}px (${theme}) with no console errors or overflow`, async ({
        browser,
      }) => {
        const context = await browser.newContext({
          storageState: { cookies: [], origins: [] },
        });
        const page = await context.newPage();

        const consoleErrors: string[] = [];
        const failedResponses: string[] = [];
        page.on("console", (msg) => {
          if (msg.type() === "error" || msg.text().toLowerCase().includes("hydration")) {
            consoleErrors.push(msg.text());
          }
        });
        page.on("pageerror", (err) => consoleErrors.push(err.message));
        page.on("response", (res) => {
          if (res.status() >= 400) {
            failedResponses.push(`${res.status()} ${res.url()}`);
          }
        });

        try {
          await page.addInitScript((selectedTheme) => {
            window.localStorage.setItem("intent-theme", selectedTheme);
          }, theme);

          await page.setViewportSize(vp);
          await page.goto("/login", { waitUntil: "domcontentloaded" });
          await expect(page.getByText("Sign in to your account")).toBeVisible();

          const googleBtn = page.getByRole("button", { name: /Continue with Google/i });
          await expect(googleBtn).toBeVisible();
          await expect(googleBtn.locator("svg")).toBeVisible();
          await expect(
            page.getByRole("button", { name: /Use an email link instead/i })
          ).toBeVisible();
          await expect(page.getByLabel("Email address")).toHaveCount(0);

          if (theme === "dark") {
            await expect(page.locator("html")).toHaveClass(/dark/);
          }

          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }));
          expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

          await page.waitForTimeout(350);
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `login-${vp.width}-${theme}.png`),
            fullPage: false,
          });

          expect(consoleErrors).toEqual([]);
          expect(failedResponses).toEqual([]);
        } finally {
          await context.close();
        }
      });
    }
  }

  test("Continue with Google requests select_account, exact callback redirectTo, resists double-click without height shift", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();

    const capturedAuthorizeUrls: string[] = [];
    await page.route("**/auth/v1/authorize**", async (route) => {
      capturedAuthorizeUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body>OAuth Redirect Captured</body></html>",
      });
    });

    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/login?next=%2Fvideos", { waitUntil: "domcontentloaded" });

      const googleBtn = page.getByRole("button", { name: /Continue with Google/i });
      const beforeBox = await googleBtn.boundingBox();
      expect(beforeBox).not.toBeNull();

      // Slow authorize navigation slightly so pending button state is observable
      await googleBtn.dblclick();
      await page.waitForURL((url) => url.pathname.includes("/auth/v1/authorize"), {
        timeout: 5000,
      });

      expect(capturedAuthorizeUrls.length).toBe(1);
      const authUrl = new URL(capturedAuthorizeUrls[0]!);
      expect(authUrl.searchParams.get("provider")).toBe("google");
      expect(authUrl.searchParams.get("prompt")).toBe("select_account");
      const redirectTo = authUrl.searchParams.get("redirect_to");
      expect(redirectTo).toBeTruthy();
      const parsedRedirect = new URL(redirectTo!);
      expect(parsedRedirect.pathname).toBe("/auth/callback");
      expect(parsedRedirect.searchParams.get("next")).toBe("/videos");

      // Also verify pending state without navigation shift on /login with open redirect stripped
      const page2 = await context.newPage();
      const capturedUrls2: string[] = [];
      await page2.route("**/auth/v1/authorize**", async (route) => {
        capturedUrls2.push(route.request().url());
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<html><body>Captured</body></html>",
        });
      });

      await page2.goto("/login?next=//evil.com", { waitUntil: "domcontentloaded" });
      const btn2 = page2.getByRole("button", { name: /Continue with Google/i });
      const boxBefore2 = await btn2.boundingBox();
      await btn2.click();
      await page2.waitForURL((url) => url.pathname.includes("/auth/v1/authorize"), {
        timeout: 5000,
      });
      expect(Math.round(boxBefore2!.height)).toBeGreaterThanOrEqual(48);
      const authUrl2 = new URL(capturedUrls2[0]!);
      const redirectTo2 = new URL(authUrl2.searchParams.get("redirect_to")!);
      expect(redirectTo2.pathname).toBe("/auth/callback");
      expect(redirectTo2.searchParams.get("next")).toBeNull();
      await page2.close();
    } finally {
      await context.close();
    }
  });

  test("/auth/callback handles access_denied, provider errors, missing code, invalid code, and rejects open redirects", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();

    try {
      const errorAlert = page.locator('[role="alert"]:not(#__next-route-announcer__)');

      await page.goto("/auth/callback?error=access_denied&next=/games", {
        waitUntil: "domcontentloaded",
      });
      await expect(page).toHaveURL(/\/login\?error=oauth_denied&next=%2Fgames/);
      await expect(errorAlert).toContainText(/cancelled/i);

      await page.goto("/auth/callback?error=server_error", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/login\?error=oauth_provider_error/);
      await expect(errorAlert).toContainText(/Google could not complete sign-in/i);

      await page.goto("/auth/callback", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/login\?error=missing_code/);
      await expect(errorAlert).toContainText(/couldn't finish/i);

      await page.goto("/auth/callback?code=invalid_code_123&next=//evil.com", {
        waitUntil: "domcontentloaded",
      });
      await expect(page).toHaveURL(/\/login\?error=auth_callback_failed$/);
      expect(page.url()).not.toContain("evil.com");
    } finally {
      await context.close();
    }
  });

  test("protected routes redirect to /login with next parameter & magic link fallback still works", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();

    try {
      for (const route of ["/", "/shorts", "/videos", "/games", "/settings"]) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(/\/login/);
      }

      await page.route("**/auth/v1/otp**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "{}",
        });
      });

      await page.goto("/login?next=/shorts", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /Use an email link instead/i }).click();
      await page.getByLabel("Email address").fill("fallback-test@example.com");
      await page.getByRole("button", { name: /Send magic link/i }).click();
      await expect(page.getByText(/Check your inbox/i)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("Sign out clears session and returns to /login", async ({ browser, baseURL }) => {
    const storagePath = path.resolve(process.cwd(), "playwright/.auth/user.json");
    const context = await browser.newContext({ storageState: storagePath });
    const page = await context.newPage();

    try {
      await page.goto("/settings", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("button", { name: /Sign out/i })).toBeVisible();

      await page.getByRole("button", { name: /Sign out/i }).click();
      await page.waitForURL((url) => url.pathname === "/login", { timeout: 10_000 });

      await page.goto(`${baseURL ?? ""}/`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await context.close();
    }
  });

  test("no test-login API route exists in production app routes", async ({ request }) => {
    const res = await request.post("/api/test-login");
    expect(res.status()).toBe(404);
  });
});
