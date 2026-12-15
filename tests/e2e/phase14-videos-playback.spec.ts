import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  resetUserTestState,
  STORAGE_STATE_PATH,
} from "./helpers/testEnv";

const SCREENSHOT_DIR = path.resolve(process.cwd(), "scratch/phase14-screenshots");

// Official YouTube API reference video (always public & embeddable)
const SAMPLE_YT_ID = "M7lc1UVf-VE";
const SAMPLE_YT_URL = `https://www.youtube.com/watch?v=${SAMPLE_YT_ID}`;

const CANDIDATE_TIMEZONES = [
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Atlantic/Azores",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Athens",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

function getLocalHourAndDate(tz: string): { hour: number; date: string } {
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const hour = Number(hourStr) % 24;
  return { hour, date };
}

function findTimezoneForWindowState(wantOpen: boolean): { tz: string; localDate: string } {
  for (const tz of CANDIDATE_TIMEZONES) {
    const { hour, date } = getLocalHourAndDate(tz);
    const isOpen = hour >= 0 && hour < 8;
    if (isOpen === wantOpen) {
      return { tz, localDate: date };
    }
  }
  throw new Error(`No candidate timezone currently has windowOpen=${String(wantOpen)}`);
}

async function seedDailyVideoSelection(options?: {
  wantWindowOpen?: boolean;
  slot1Url?: string;
  slot1EmbedUrl?: string | null;
  slot1Provider?: string;
  slot1Title?: string;
  embeddable?: boolean;
  unsupportedReason?: string | null;
}) {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();

  const wantOpen = options?.wantWindowOpen ?? false;
  const { tz, localDate } = findTimezoneForWindowState(wantOpen);

  const { error: tzErr } = await admin
    .from("profiles")
    .update({ timezone: tz })
    .eq("id", userId);
  if (tzErr) throw tzErr;

  const { error } = await admin.from("daily_video_selections").insert({
    user_id: userId,
    local_date: localDate,
    slot_index: 1,
    provider: options?.slot1Provider ?? "YouTube",
    title: options?.slot1Title ?? "YouTube Developers API Demo",
    url: options?.slot1Url ?? SAMPLE_YT_URL,
    embed_url:
      options?.slot1EmbedUrl === undefined
        ? // Deliberately store legacy youtube.com/embed to prove client+spec upgrade to youtube-nocookie.com
          `https://www.youtube.com/embed/${SAMPLE_YT_ID}`
        : options.slot1EmbedUrl,
    duration_seconds: 1300,
    is_embeddable: options?.embeddable ?? true,
    unsupported_reason: options?.unsupportedReason ?? null,
  });

  if (error) throw error;
  return { userId, tz, localDate };
}

test.describe("Phase 14: Daily Videos Mobile & Desktop Playback", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  for (const vp of [
    { width: 390, height: 844, name: "390px" },
    { width: 360, height: 740, name: "360px" },
  ]) {
    test(`mobile (${vp.name} touch context): Play opens sheet above dock, YouTube reaches playing state, Watch/Open on YouTube works, Close destroys player`, async ({
      browser,
    }) => {
      await seedDailyVideoSelection({ wantWindowOpen: true });

      const context = await browser.newContext({
        storageState: STORAGE_STATE_PATH,
        viewport: { width: vp.width, height: vp.height },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      const failedNetwork: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.text().toLowerCase().includes("hydration")) {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (err) => consoleErrors.push(err.message));
      page.on("response", (res) => {
        if (res.status() >= 400 && !res.url().includes("favicon")) {
          failedNetwork.push(`${res.status()} ${res.url()}`);
        }
      });

      try {
        await page.goto("/videos", { waitUntil: "domcontentloaded" });

        // Ensure mobile has ONLY 0 iframes before opening sheet (no hidden desktop iframe)
        await expect(page.locator("iframe")).toHaveCount(0);

        const playBtn = page.getByRole("button", { name: /Play Ticket 1/i });
        await expect(playBtn).toBeVisible();
        await playBtn.tap();

        const sheet = page.getByRole("dialog");
        await expect(sheet).toBeVisible();

        // Player container is inside data-vaul-no-drag so Vaul does not swallow taps
        const noDragPlayerHost = sheet.locator("[data-vaul-no-drag] iframe").first();
        await expect(noDragPlayerHost).toBeVisible();

        // Verify strict YouTube attributes & nocookie src
        const attrs = await noDragPlayerHost.evaluate((el) => ({
          src: el.getAttribute("src") ?? "",
          referrerPolicy: el.getAttribute("referrerpolicy") ?? "",
          allow: el.getAttribute("allow") ?? "",
          sandbox: el.getAttribute("sandbox") ?? "",
          allowFullscreen: el.hasAttribute("allowfullscreen"),
        }));

        expect(attrs.src).toContain(`https://www.youtube-nocookie.com/embed/${SAMPLE_YT_ID}`);
        expect(attrs.src).toContain("playsinline=1");
        expect(attrs.src).toContain("rel=0");
        expect(attrs.src).toContain("enablejsapi=1");
        expect(attrs.referrerPolicy).toBe("strict-origin-when-cross-origin");
        expect(attrs.allow).toContain("autoplay");
        expect(attrs.allow).toContain("encrypted-media");
        expect(attrs.allow).toContain("picture-in-picture");
        expect(attrs.allow).toContain("fullscreen");
        expect(attrs.sandbox).toContain("allow-scripts");
        expect(attrs.sandbox).toContain("allow-same-origin");
        expect(attrs.sandbox).toContain("allow-presentation");
        expect(attrs.sandbox).toContain("allow-popups");
        expect(attrs.sandbox).toContain("allow-popups-to-escape-sandbox");
        expect(attrs.sandbox).toContain("allow-forms");
        expect(attrs.allowFullscreen).toBe(true);

        // Zero overlays cover the iframe center
        const centerHit = await noDragPlayerHost.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return {
            tag: hit?.tagName.toLowerCase() ?? "null",
            isIframe: hit === el,
            ratio: r.width / r.height,
          };
        });
        expect(centerHit.isIframe).toBe(true);
        expect(centerHit.ratio).toBeGreaterThan(1.7);
        expect(centerHit.ratio).toBeLessThan(1.85);

        // Allow Vaul slide-in animation (~400ms) to settle before measuring above-dock coordinates
        await page.waitForTimeout(450);

        // Sheet sits cleanly above mobile dock and controls sit inside visible scrollable bounds
        const layoutBoxes = await page.evaluate(() => {
          const dialog = document.querySelector("[role='dialog']")!;
          const dock = document.querySelector("[data-testid='mobile-dock-portal'] nav")!;
          const dRect = dialog.getBoundingClientRect();
          const dockRect = dock.getBoundingClientRect();
          return {
            dialogTop: dRect.top,
            dialogBottom: dRect.bottom,
            dockTop: dockRect.top,
            vh: window.innerHeight,
          };
        });
        expect(layoutBoxes.dialogTop).toBeGreaterThanOrEqual(0);
        expect(layoutBoxes.dialogBottom).toBeLessThanOrEqual(layoutBoxes.dockTop + 2);

        const openLink = sheet.getByRole("link", { name: "Open on YouTube" });
        await expect(openLink).toBeVisible();
        await expect(openLink).toHaveAttribute("href", SAMPLE_YT_URL);

        const closeBtn = sheet.getByRole("button", { name: /^Close$/i });
        await expect(closeBtn).toBeVisible();

        if (vp.width === 390) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "mobile-390-videos-sheet-light.png"),
            fullPage: false,
          });
        }

        // Wait for YouTube embed to finish loading and verify both Play/Pause state & popup permission
        const sheetPlayOrPause = sheet
          .getByRole("button", { name: /^(Play|Pause|Starting\.\.\.)$/i })
          .first();
        await expect(sheetPlayOrPause).toBeVisible();

        // Trigger explicit gesture tap if still paused
        const currentLabel = (await sheetPlayOrPause.innerText()).trim();
        if (currentLabel === "Play") {
          await sheetPlayOrPause.tap();
        }

        // Confirm YouTube player enters active playing state inside real YT iframe
        const ytFrame = page.frameLocator("iframe").first();
        await expect(ytFrame.locator(".html5-video-player")).toHaveClass(/playing-mode|buffering-mode/, {
          timeout: 12_000,
        });
        await expect(sheet.getByRole("button", { name: /^Pause$/i })).toBeVisible({
          timeout: 12_000,
        });

        // Verify Watch on YouTube inside embed iframe is NOT blocked by sandbox
        const watchOnYt = ytFrame.getByRole("link", { name: /Watch on YouTube/i });
        if (await watchOnYt.isVisible().catch(() => false)) {
          const popupPromise = context.waitForEvent("page", { timeout: 4000 });
          await watchOnYt.click();
          const popup = await popupPromise;
          await popup.close();
        }

        // Close button destroys player cleanly (zero iframes remaining)
        await closeBtn.tap();
        await expect(sheet).toBeHidden();
        await expect(page.locator("iframe")).toHaveCount(0);

        // Verify independence: Daily Video playback does not touch Game attempts
        await page.goto("/games", { waitUntil: "domcontentloaded" });
        await expect(page.getByText(/4 attempts left/i)).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(failedNetwork).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }

  test("mobile & desktop work identically when morning window is SEALED and after page refresh", async ({
    browser,
  }) => {
    await seedDailyVideoSelection({ wantWindowOpen: false });

    // 1. Mobile 390px sealed + reload check
    const mobileCtx = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mobileCtx.newPage();

    try {
      await mPage.goto("/videos", { waitUntil: "domcontentloaded" });
      await expect(
        mPage.getByText("SEALED", { exact: true }).locator("visible=true").first()
      ).toBeVisible();
      await expect(mPage.getByRole("button", { name: /Play Ticket 1/i })).toBeVisible();

      await mPage.reload({ waitUntil: "domcontentloaded" });
      await mPage.getByRole("button", { name: /Play Ticket 1/i }).tap();

      const sheet = mPage.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await expect(sheet.locator("iframe").first()).toHaveAttribute(
        "src",
        new RegExp(`youtube-nocookie\\.com/embed/${SAMPLE_YT_ID}`)
      );

      await sheet.getByRole("button", { name: /^Close$/i }).tap();
      await expect(sheet).toBeHidden();
      await expect(mPage.locator("iframe")).toHaveCount(0);
    } finally {
      await mobileCtx.close();
    }

    // 2. Desktop 1440px sealed + reload check
    const desktopCtx = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 1440, height: 900 },
    });
    const dPage = await desktopCtx.newPage();

    const consoleErrors: string[] = [];
    dPage.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });

    try {
      await dPage.goto("/videos", { waitUntil: "domcontentloaded" });
      await expect(
        dPage.getByText("SEALED", { exact: true }).locator("visible=true").first()
      ).toBeVisible();

      const inlineIframe = dPage.locator("iframe").first();
      await expect(inlineIframe).toBeVisible();
      await expect(inlineIframe).toHaveAttribute(
        "src",
        new RegExp(`youtube-nocookie\\.com/embed/${SAMPLE_YT_ID}`)
      );
      await expect(inlineIframe).toHaveAttribute(
        "sandbox",
        /allow-popups.*allow-popups-to-escape-sandbox/
      );
      await expect(inlineIframe).toHaveAttribute(
        "referrerpolicy",
        "strict-origin-when-cross-origin"
      );

      // Play inline with user gesture
      const playSlot1 = dPage.getByRole("button", { name: "Play Slot 1" });
      await expect(playSlot1).toBeVisible();
      await playSlot1.click();

      const ytFrame = dPage.frameLocator("iframe").first();
      await expect(ytFrame.locator(".html5-video-player")).toHaveClass(/playing-mode|buffering-mode/, {
        timeout: 12_000,
      });

      // Open Desktop Theater sheet -> Play -> Open on YouTube link -> Close destroys modal player
      await dPage.getByRole("button", { name: "Open player" }).click();
      const theater = dPage.getByRole("dialog");
      await expect(theater).toBeVisible();
      await expect(theater.getByRole("link", { name: "Open on YouTube" })).toHaveAttribute(
        "href",
        SAMPLE_YT_URL
      );

      await dPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "desktop-1440-videos-theater-light.png"),
        fullPage: false,
      });

      await theater.getByRole("button", { name: /^Close$/i }).click();
      await expect(theater).toBeHidden();

      // Reload keeps slot playable cleanly
      await dPage.reload({ waitUntil: "domcontentloaded" });
      await expect(dPage.getByRole("button", { name: "Play Slot 1" })).toBeVisible();
      await dPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "desktop-1440-videos-light.png"),
        fullPage: false,
      });

      expect(consoleErrors).toEqual([]);
    } finally {
      await desktopCtx.close();
    }
  });

  test("unsupported embed detection (onError 150/153 + pre-flagged unembeddable) shows working Open link and hides dead Play button", async ({
    browser,
  }) => {
    await seedDailyVideoSelection({ wantWindowOpen: true });

    const context = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });

    // Mock YT IFrame API to immediately invoke onError({ data: 150 })
    await context.addInitScript(() => {
      window.YT = {
        Player: function (_el: unknown, opts: { events?: { onError?: (e: { data: number }) => void } }) {
          setTimeout(() => {
            opts?.events?.onError?.({ data: 150 });
          }, 50);
          return {
            playVideo() {},
            pauseVideo() {},
            stopVideo() {},
            mute() {},
            unMute() {},
            isMuted() { return false; },
            seekTo() {},
            getCurrentTime() { return 0; },
            getDuration() { return 0; },
            getVideoLoadedFraction() { return 0; },
            getAvailablePlaybackRates() { return [1]; },
            getPlaybackRate() { return 1; },
            setPlaybackRate() {},
            getPlayerState() { return -1; },
            destroy() {},
          };
        } as unknown as NonNullable<typeof window.YT>["Player"],
      };
    });

    const page = await context.newPage();

    try {
      await page.goto("/videos", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /Play Ticket 1/i }).tap();

      const sheet = page.getByRole("dialog");
      const fallback = sheet.getByTestId("video-unsupported-fallback");
      await expect(fallback).toBeVisible();
      await expect(fallback).toContainText(/uploader disabled embedded playback/i);

      // No dead Play button shown in sheet controls once unsupported is detected
      await expect(sheet.getByRole("button", { name: /^(Play|Pause)$/i })).toHaveCount(0);

      // Working Open on YouTube link inside fallback
      const fallbackLink = fallback.getByRole("link", { name: "Open on YouTube" });
      await expect(fallbackLink).toHaveAttribute("href", SAMPLE_YT_URL);
      await expect(fallbackLink).toHaveAttribute("target", "_blank");
    } finally {
      await context.close();
    }

    // Also verify pre-flagged is_embeddable: false in DB hides Play on ticket row and offers Open link
    await seedDailyVideoSelection({
      wantWindowOpen: true,
      embeddable: false,
      slot1EmbedUrl: null,
      unsupportedReason: "The creator disabled embedded playback.",
    });

    const ctx2 = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page2 = await ctx2.newPage();
    try {
      await page2.goto("/videos", { waitUntil: "domcontentloaded" });
      await expect(page2.getByRole("button", { name: /Play Ticket 1/i })).toHaveCount(0);
      await expect(page2.getByRole("link", { name: /Open on YouTube \(Ticket 1\)/i })).toHaveAttribute(
        "href",
        SAMPLE_YT_URL
      );
    } finally {
      await ctx2.close();
    }
  });

  test("captures Phase 14 light & dark screenshots at 390px, 768px, and 1440px", async ({
    browser,
  }) => {
    await seedDailyVideoSelection({ wantWindowOpen: true });

    for (const theme of ["light", "dark"] as const) {
      for (const vp of [
        { name: "390", width: 390, height: 844, hasTouch: true, isMobile: true },
        { name: "768", width: 768, height: 1024, hasTouch: false, isMobile: false },
        { name: "1440", width: 1440, height: 900, hasTouch: false, isMobile: false },
      ]) {
        const ctx = await browser.newContext({
          storageState: STORAGE_STATE_PATH,
          viewport: { width: vp.width, height: vp.height },
          hasTouch: vp.hasTouch,
          isMobile: vp.isMobile,
        });
        const page = await ctx.newPage();
        await page.addInitScript((t) => {
          window.localStorage.setItem("intent-theme", t);
        }, theme);
        try {
          await page.goto("/videos", { waitUntil: "domcontentloaded" });
          await page.waitForTimeout(500);
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `videos-${vp.name}-${theme}.png`),
            fullPage: false,
          });
          if (vp.width === 390 && theme === "dark") {
            await page.getByRole("button", { name: /Play Ticket 1/i }).tap();
            await page.waitForTimeout(500);
            await page.screenshot({
              path: path.join(SCREENSHOT_DIR, "mobile-390-videos-sheet-dark.png"),
              fullPage: false,
            });
          }
        } finally {
          await ctx.close();
        }
      }
    }
  });
});
