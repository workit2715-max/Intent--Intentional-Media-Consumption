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
const SAMPLE_YT_ID = "M7lc1UVf-VE";
const SAMPLE_YT_URL = `https://www.youtube.com/watch?v=${SAMPLE_YT_ID}`;

async function seedYouTubeVideoSlot1() {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();

  const tz = "Asia/Kolkata";
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  await admin.from("profiles").update({ timezone: tz }).eq("id", userId);
  const { error } = await admin.from("daily_video_selections").insert({
    user_id: userId,
    local_date: localDate,
    slot_index: 1,
    provider: "YouTube",
    title: "YouTube Developers API Demo",
    url: SAMPLE_YT_URL,
    embed_url: `https://www.youtube-nocookie.com/embed/${SAMPLE_YT_ID}?playsinline=1&rel=0&enablejsapi=1`,
    duration_seconds: 1300,
    is_embeddable: true,
  });
  if (error) throw error;
}

function parseMmSs(label: string): number {
  const [m, s] = label.trim().split(":").map(Number);
  return (m ?? 0) * 60 + (s ?? 0);
}

test.describe("Phase 14b: Mobile Touch Controls, Ancestor Isolation & Fullscreen", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  for (const vp of [
    { width: 390, height: 844, name: "390px" },
    { width: 360, height: 740, name: "360px" },
  ]) {
    test(`mobile (${vp.name} touch): controls=0 + custom 44px controls work by real touch, elementFromPoint clear, fullscreen & reopen work`, async ({
      browser,
    }) => {
      await seedYouTubeVideoSlot1();

      const context = await browser.newContext({
        storageState: STORAGE_STATE_PATH,
        viewport: { width: vp.width, height: vp.height },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      const failedNetwork: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error" || m.text().toLowerCase().includes("hydration")) {
          consoleErrors.push(m.text());
        }
      });
      page.on("pageerror", (err) => consoleErrors.push(err.message));
      page.on("response", (r) => {
        if (r.status() >= 400 && !r.url().includes("favicon")) {
          failedNetwork.push(`${r.status()} ${r.url()}`);
        }
      });

      try {
        await page.goto("/videos", { waitUntil: "domcontentloaded" });

        // Open sheet via explicit Play button on Ticket 1
        await page.getByRole("button", { name: /Play Ticket 1/i }).tap();
        const sheet = page.getByRole("dialog");
        await expect(sheet).toBeVisible();

        // Wait briefly for opening transition
        await page.waitForTimeout(450);

        // 1. elementFromPoint over the iframe and every custom control inside sheet must be unobstructed
        const hitAudit = await page.evaluate(() => {
          const iframe = document.querySelector("[role='dialog'] iframe");
          if (!iframe) return { ok: false, reason: "no iframe" };
          const r = iframe.getBoundingClientRect();
          const iframePoints = [
            { x: r.left + r.width / 2, y: r.top + r.height / 2 },
            { x: r.left + 16, y: r.bottom - 16 },
            { x: r.right - 16, y: r.bottom - 16 },
          ].map((pt) => {
            const hit = document.elementFromPoint(pt.x, pt.y);
            return hit === iframe;
          });

          const controls = Array.from(
            document.querySelectorAll(
              "[data-testid='mobile-video-custom-controls'] button, [data-testid='mobile-video-custom-controls'] input"
            )
          );
          const controlResults = controls.map((el) => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return {
              label: el.getAttribute("aria-label") || el.textContent?.trim() || el.tagName,
              height: box.height,
              unobstructed: !!hit && (hit === el || el.contains(hit) || hit.contains(el)),
            };
          });

          // Verify sandbox, referrerPolicy, allow, controls=0, data-vaul-no-drag, touch-action: auto
          const noDragParent = iframe.closest("[data-vaul-no-drag]") as HTMLElement | null;
          const playerStyle = window.getComputedStyle(iframe);
          const stageStyle = noDragParent ? window.getComputedStyle(noDragParent) : null;

          return {
            ok: true,
            iframePointsAllHit: iframePoints.every(Boolean),
            controlResults,
            hasNoDrag: Boolean(noDragParent),
            playerPointerEvents: playerStyle.pointerEvents,
            playerTouchAction: playerStyle.touchAction,
            stageTouchAction: stageStyle?.touchAction ?? null,
            src: iframe.getAttribute("src") ?? "",
            sandbox: iframe.getAttribute("sandbox") ?? "",
            referrerPolicy: iframe.getAttribute("referrerpolicy") ?? "",
            allow: iframe.getAttribute("allow") ?? "",
            allowFullscreen: iframe.hasAttribute("allowfullscreen"),
          };
        });

        expect(hitAudit.ok).toBe(true);
        expect(hitAudit.iframePointsAllHit).toBe(true);
        expect(hitAudit.hasNoDrag).toBe(true);
        expect(hitAudit.playerPointerEvents).toBe("auto");
        expect(hitAudit.playerTouchAction).toBe("auto");
        expect(hitAudit.stageTouchAction).toBe("auto");
        expect(hitAudit.src).toContain(`https://www.youtube-nocookie.com/embed/${SAMPLE_YT_ID}`);
        expect(hitAudit.src).toContain("controls=0");
        expect(hitAudit.src).toContain("enablejsapi=1");
        expect(hitAudit.sandbox).toContain("allow-scripts");
        expect(hitAudit.sandbox).toContain("allow-same-origin");
        expect(hitAudit.sandbox).toContain("allow-presentation");
        expect(hitAudit.sandbox).toContain("allow-popups");
        expect(hitAudit.sandbox).toContain("allow-popups-to-escape-sandbox");
        expect(hitAudit.sandbox).toContain("allow-forms");
        expect(hitAudit.referrerPolicy).toBe("strict-origin-when-cross-origin");
        expect(hitAudit.allow).toContain("fullscreen");
        expect(hitAudit.allowFullscreen).toBe(true);

        for (const cr of hitAudit.controlResults ?? []) {
          expect(cr.unobstructed, `Control covered: ${cr.label}`).toBe(true);
          expect(cr.height, `Touch hit height < 44px on ${cr.label}`).toBeGreaterThanOrEqual(44);
        }

        // 2. Real playback reaches playing state via Player API & Play/Pause toggle works by touch
        const customControls = sheet.getByTestId("mobile-video-custom-controls");
        const ytFrame = page.frameLocator("[role='dialog'] iframe").first();
        await expect(ytFrame.locator(".html5-video-player")).toHaveClass(
          /playing-mode|buffering-mode/,
          { timeout: 12_000 }
        );
        await expect(customControls.getByRole("button", { name: /^Pause$/i })).toBeVisible({
          timeout: 12_000,
        });

        // Total duration populated from YT getDuration()
        await expect(customControls.getByTestId("video-total-time")).not.toHaveText("0:00", {
          timeout: 8000,
        });

        // 3. +10s and -10s seek update Player API getCurrentTime()
        const tBefore = parseMmSs(await customControls.getByTestId("video-current-time").innerText());
        await customControls.getByRole("button", { name: "Forward 10 seconds" }).tap();
        await expect
          .poll(
            async () =>
              parseMmSs(await customControls.getByTestId("video-current-time").innerText()),
            { timeout: 6000 }
          )
          .toBeGreaterThanOrEqual(tBefore + 8);

        // Wait for YouTube Player API poll to settle on the seeked position before reading tMid
        await page.waitForTimeout(450);
        await expect
          .poll(
            async () =>
              parseMmSs(await customControls.getByTestId("video-current-time").innerText()),
            { timeout: 6000 }
          )
          .toBeGreaterThanOrEqual(tBefore + 8);

        const tMid = parseMmSs(await customControls.getByTestId("video-current-time").innerText());
        await customControls.getByRole("button", { name: "Back 10 seconds" }).tap();
        await expect
          .poll(
            async () =>
              parseMmSs(await customControls.getByTestId("video-current-time").innerText()),
            { timeout: 6000 }
          )
          .toBeLessThan(tMid);

        // 4. Mute / Unmute toggles Player API isMuted()
        const muteBtn = customControls.getByRole("button", { name: "Mute video" });
        await muteBtn.tap();
        await expect(customControls.getByRole("button", { name: "Unmute video" })).toHaveAttribute(
          "aria-pressed",
          "true"
        );
        await customControls.getByRole("button", { name: "Unmute video" }).tap();
        await expect(customControls.getByRole("button", { name: "Mute video" })).toHaveAttribute(
          "aria-pressed",
          "false"
        );

        // 5. Speed menu built from getAvailablePlaybackRates() updates rate
        await customControls.getByRole("button", { name: /Playback speed 1x/i }).tap();
        const speed15 = customControls.getByRole("menuitemradio", { name: "1.5x" });
        await expect(speed15).toBeVisible();
        await speed15.tap();
        await expect(
          customControls.getByRole("button", { name: /Playback speed 1\.5x/i })
        ).toBeVisible();

        // 6. Pause & Play by touch
        await customControls.getByRole("button", { name: /^Pause$/i }).tap();
        await expect(customControls.getByRole("button", { name: /^Play$/i })).toBeVisible({
          timeout: 6000,
        });
        await customControls.getByRole("button", { name: /^Play$/i }).tap();
        await expect(customControls.getByRole("button", { name: /^Pause$/i })).toBeVisible({
          timeout: 6000,
        });

        // 7. Fullscreen button triggers real fullscreenchange & Exit fullscreen works
        await page.evaluate(() => {
          (window as unknown as { __fsHistory: boolean[] }).__fsHistory = [];
          document.addEventListener("fullscreenchange", () => {
            (window as unknown as { __fsHistory: boolean[] }).__fsHistory.push(
              Boolean(document.fullscreenElement)
            );
          });
        });
        await customControls.getByRole("button", { name: "Enter fullscreen" }).tap();
        await expect(
          customControls.getByRole("button", { name: "Exit fullscreen" })
        ).toBeVisible({ timeout: 5000 });
        await customControls.getByRole("button", { name: "Exit fullscreen" }).tap();
        await expect(
          customControls.getByRole("button", { name: "Enter fullscreen" })
        ).toBeVisible({ timeout: 5000 });
        const fsHistory = await page.evaluate(
          () => (window as unknown as { __fsHistory: boolean[] }).__fsHistory
        );
        expect(fsHistory).toContain(true);

        if (vp.width === 390) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "mobile-390-videos-custom-controls-light.png"),
            fullPage: false,
          });
        }

        // 8. Close destroys player, Reopen keeps controls working, Second Close destroys player cleanly
        await sheet.getByRole("button", { name: /^Close$/i }).tap();
        await expect(sheet).toBeHidden();
        await expect(page.locator("iframe")).toHaveCount(0);

        await page.getByRole("button", { name: /Play Ticket 1/i }).tap();
        await expect(sheet).toBeVisible();
        await expect(sheet.locator("iframe")).toHaveCount(1);
        await expect(customControls.getByRole("button", { name: /^Pause$/i })).toBeVisible({
          timeout: 12_000,
        });
        await customControls.getByRole("button", { name: "Mute video" }).tap();
        await expect(customControls.getByRole("button", { name: "Unmute video" })).toBeVisible();

        await sheet.getByRole("button", { name: /^Close$/i }).tap();
        await expect(sheet).toBeHidden();
        await expect(page.locator("iframe")).toHaveCount(0);

        // 9. Independence: Games still show 4 attempts left
        await page.goto("/games", { waitUntil: "domcontentloaded" });
        await expect(page.getByText(/4 attempts left/i)).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(failedNetwork).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop (1440px): keeps controls=1 native bar + Theater dialog works and closes cleanly", async ({
    browser,
  }) => {
    await seedYouTubeVideoSlot1();
    const context = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    try {
      await page.goto("/videos", { waitUntil: "domcontentloaded" });
      const inlineIframe = page.locator("iframe").first();
      await expect(inlineIframe).toHaveAttribute("src", /controls=1/);
      await expect(inlineIframe).toHaveAttribute("sandbox", /allow-forms/);

      await page.getByRole("button", { name: "Play Slot 1" }).click();
      await expect(page.getByRole("button", { name: "Pause Slot 1" })).toBeVisible({
        timeout: 12_000,
      });

      await page.getByRole("button", { name: "Open player" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("iframe").first()).toHaveAttribute("src", /controls=1/);
      await dialog.getByRole("button", { name: /^Close$/i }).click();
      await expect(dialog).toBeHidden();
    } finally {
      await context.close();
    }
  });
});
