import { expect, test } from "@playwright/test";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  resetUserTestState,
} from "./helpers/testEnv";

function localDateInTz(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function seedExternalGameSelection(url: string, title: string, provider = "NYT Games") {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();
  const today = localDateInTz("Asia/Kolkata");

  const { data: selection, error } = await admin
    .from("daily_game_selections")
    .insert({
      user_id: userId,
      local_date: today,
      slot_index: 1,
      provider,
      title,
      url,
      embed_url: null,
      launch_mode: "external_tab",
    })
    .select()
    .single();
  if (error || !selection) throw error ?? new Error("Failed to seed external game selection");
  return { userId, admin, selection };
}

test.describe("Games: curated auto-close vs custom URL noopener/noreferrer manual-close", () => {
  test("curated preset host: closes external game tab automatically in real Chrome on session expiry", async ({
    page,
    context,
  }) => {
    const targetUrl = "https://www.nytimes.com/games/connections";
    const { userId, admin } = await seedExternalGameSelection(
      targetUrl,
      "Connections",
      "NYT Games"
    );

    await context.route("https://www.nytimes.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>Curated NYT Game Loaded</h1></body></html>",
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "domcontentloaded" });

    const playBtn = page.getByRole("button", { name: /^Play/i }).first();
    await expect(playBtn).toBeEnabled({ timeout: 15000 });
    await expect(page.getByTestId("custom-manual-close-hint-1")).toHaveCount(0);

    const [gamePage] = await Promise.all([context.waitForEvent("page"), playBtn.click()]);
    await gamePage.waitForLoadState("domcontentloaded");
    await gamePage.bringToFront();

    await expect(page.getByText(/Active game session/i)).toBeVisible({ timeout: 15000 });
    expect(gamePage.isClosed()).toBe(false);

    const soonIso = new Date(Date.now() + 2000).toISOString();
    const { error: upErr } = await admin
      .from("game_sessions")
      .update({ expires_at: soonIso })
      .eq("user_id", userId)
      .eq("status", "active");
    expect(upErr).toBeNull();

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => gamePage.isClosed(), { timeout: 12000 }).toBe(true);

    await expect(
      page.getByText(/Your 10-minute session ended and the external tab closed/i).first()
    ).toBeVisible({ timeout: 10000 });
  });

  test("curated preset host: never claims closed when Cross-Origin-Opener-Policy severs opener handle", async ({
    page,
    context,
  }) => {
    const coopUrl = "https://poki.com/en/g/2048";
    const { userId, admin } = await seedExternalGameSelection(coopUrl, "2048", "Poki");

    await context.route("https://poki.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "text/html",
          "Cross-Origin-Opener-Policy": "same-origin",
        },
        body: "<html><body><h1>COOP Game Still Open</h1></body></html>",
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "domcontentloaded" });

    const playBtn = page.getByRole("button", { name: /^Play/i }).first();
    await expect(playBtn).toBeEnabled({ timeout: 15000 });

    const [gamePage] = await Promise.all([context.waitForEvent("page"), playBtn.click()]);
    await gamePage.waitForLoadState("domcontentloaded");
    await expect(page.getByText(/Active game session/i)).toBeVisible({ timeout: 15000 });

    const soonIso = new Date(Date.now() + 1800).toISOString();
    const { error: upErr } = await admin
      .from("game_sessions")
      .update({ expires_at: soonIso })
      .eq("user_id", userId)
      .eq("status", "active");
    expect(upErr).toBeNull();

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(page.getByText(/Close the external tab manually/i).first()).toBeVisible({
      timeout: 12000,
    });
    expect(gamePage.isClosed()).toBe(false);
    await expect(page.getByText(/and the external tab closed/i)).toHaveCount(0);

    await gamePage.close();
  });

  test("curated preset host: shows manual close instruction straight away with reason when Intent tab is refreshed", async ({
    page,
    context,
  }) => {
    const targetUrl = "https://www.nytimes.com/games/wordle/index.html";
    const { userId, admin } = await seedExternalGameSelection(targetUrl, "Wordle", "NYT Games");

    await context.route("https://www.nytimes.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>External Curated Game</h1></body></html>",
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "domcontentloaded" });

    const playBtn = page.getByRole("button", { name: /^Play/i }).first();
    await expect(playBtn).toBeEnabled({ timeout: 15000 });

    const [gamePage] = await Promise.all([context.waitForEvent("page"), playBtn.click()]);
    await gamePage.waitForLoadState("domcontentloaded");
    await expect(page.getByText(/Active game session/i)).toBeVisible({ timeout: 15000 });

    await page.reload({ waitUntil: "domcontentloaded" });

    const desktopWarning = page.getByTestId("active-manual-close-warning");
    await expect(desktopWarning).toBeVisible({ timeout: 15000 });
    await expect(desktopWarning).toContainText(/Close the external tab manually/i);
    await expect(desktopWarning).toContainText(/refreshed/i);
    await expect(desktopWarning).toContainText(/lost the tab handle/i);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileWarning = page.getByTestId("active-manual-close-warning-mobile");
    await expect(mobileWarning).toBeVisible({ timeout: 10000 });
    await expect(mobileWarning).toContainText(/refreshed/i);

    await page.setViewportSize({ width: 1440, height: 900 });
    const soonIso = new Date(Date.now() + 1200).toISOString();
    await admin
      .from("game_sessions")
      .update({ expires_at: soonIso })
      .eq("user_id", userId)
      .eq("status", "active");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(
      page.getByText(/Close the external tab manually — this Intent tab was refreshed/i).first()
    ).toBeVisible({ timeout: 12000 });
    expect(gamePage.isClosed()).toBe(false);

    await gamePage.close();
  });

  test("custom pasted URL: opens with noopener & noreferrer, drops window handle, and shows manual close from start", async ({
    page,
    context,
  }) => {
    const customUrl = "https://example.com/custom-game";
    const { userId, admin } = await seedExternalGameSelection(
      customUrl,
      "Custom Puzzle",
      "example.com"
    );

    let capturedRefererHeader: string | undefined;
    await context.route("https://example.com/**", async (route) => {
      capturedRefererHeader = route.request().headers()["referer"];
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>Custom External Game</h1></body></html>",
      });
    });

    // Desktop check before launch
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("custom-manual-close-hint-1")).toBeVisible({ timeout: 15000 });

    // Mobile check before launch
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("custom-manual-close-hint-mobile")).toBeVisible();

    // Launch from desktop
    await page.setViewportSize({ width: 1440, height: 900 });
    const playBtn = page.getByRole("button", { name: /^Play/i }).first();
    await expect(playBtn).toBeEnabled();

    const [gamePage] = await Promise.all([context.waitForEvent("page"), playBtn.click()]);
    await gamePage.waitForLoadState("domcontentloaded");

    // Verify real Chrome enforced noopener & noreferrer inside the opened custom tab
    const isolatedCheck = await gamePage.evaluate(() => ({
      openerIsNull: window.opener === null,
      referrer: document.referrer,
    }));
    expect(isolatedCheck.openerIsNull).toBe(true);
    expect(isolatedCheck.referrer).toBe("");
    expect(capturedRefererHeader).toBeUndefined();

    // Verify Intent never retained handle and displays manual close instruction from start of active session
    await expect(page.getByText(/Active game session/i)).toBeVisible({ timeout: 15000 });
    const desktopActiveWarn = page.getByTestId("active-manual-close-warning");
    await expect(desktopActiveWarn).toBeVisible();
    await expect(desktopActiveWarn).toContainText(/Close the external tab manually/i);
    await expect(desktopActiveWarn).toContainText(/noopener and noreferrer/i);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileActiveWarn = page.getByTestId("active-manual-close-warning-mobile");
    await expect(mobileActiveWarn).toBeVisible();
    await expect(mobileActiveWarn).toContainText(/noopener and noreferrer/i);

    // On expiry, custom tab remains open and expired screen shows manual close notice (never claims closed)
    await page.setViewportSize({ width: 1440, height: 900 });
    const soonIso = new Date(Date.now() + 1500).toISOString();
    await admin
      .from("game_sessions")
      .update({ expires_at: soonIso })
      .eq("user_id", userId)
      .eq("status", "active");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(
      page.getByText(/custom game URLs open with noopener and noreferrer/i).first()
    ).toBeVisible({ timeout: 12000 });
    expect(gamePage.isClosed()).toBe(false);
    await expect(page.getByText(/and the external tab closed/i)).toHaveCount(0);

    await gamePage.close();
  });

  test("curated preset host: keeps launch alarm schedule without re-cancelling, triggers fallback ringing on expiry, and Stop alarm halts it", async ({
    page,
    context,
  }) => {
    const targetUrl = "https://poki.com/en/g/sudoku";
    const { userId, admin } = await seedExternalGameSelection(targetUrl, "Sudoku", "Poki");

    await context.route("https://poki.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>Poki Sudoku</h1></body></html>",
      });
    });

    await page.addInitScript(() => {
      const proto = window.AudioContext?.prototype;
      if (!proto) return;
      (window as unknown as { __oscCreated: number }).__oscCreated = 0;
      const origCreate = proto.createOscillator;
      proto.createOscillator = function () {
        (window as unknown as { __oscCreated: number }).__oscCreated += 1;
        return origCreate.call(this);
      };
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "domcontentloaded" });

    const playBtn = page.getByRole("button", { name: /^Play/i }).first();
    await expect(playBtn).toBeEnabled({ timeout: 15000 });

    const [gamePage] = await Promise.all([context.waitForEvent("page"), playBtn.click()]);
    await gamePage.waitForLoadState("domcontentloaded");
    await expect(page.getByText(/Active game session/i)).toBeVisible({ timeout: 15000 });

    // Confirm handleLaunchGame + useEffect created only ONE 20-oscillator schedule (never double-scheduled)
    await page.waitForTimeout(300);
    const oscAfterLaunch = await page.evaluate(
      () => (window as unknown as { __oscCreated: number }).__oscCreated
    );
    expect(oscAfterLaunch).toBe(20);

    // Expire on server while scheduled alarm is still ~10m out (simulating drift/paused context)
    const pastIso = new Date(Date.now() - 500).toISOString();
    const { error: upErr } = await admin
      .from("game_sessions")
      .update({ expires_at: pastIso })
      .eq("user_id", userId)
      .eq("status", "active");
    expect(upErr).toBeNull();

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => gamePage.isClosed(), { timeout: 12000 }).toBe(true);

    // Fallback playAlarmNow() must ring immediately even though the 10m schedule was still pending
    const stopAlarmBtn = page.getByRole("button", { name: "Stop alarm" }).first();
    await expect(stopAlarmBtn).toBeVisible({ timeout: 10000 });
    const oscAfterExpiry = await page.evaluate(
      () => (window as unknown as { __oscCreated: number }).__oscCreated
    );
    expect(oscAfterExpiry).toBeGreaterThanOrEqual(40);

    await stopAlarmBtn.click();
    await expect(page.getByRole("button", { name: "Stop alarm" })).toHaveCount(0);
    await expect(
      page.getByText(/Your 10-minute session ended and the external tab closed/i).first()
    ).toBeVisible();
  });
});
