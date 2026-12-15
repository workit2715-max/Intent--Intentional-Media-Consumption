import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  resetUserTestState,
} from "./helpers/testEnv";

const PHASE10_SCREENSHOT_DIR = path.resolve(
  "C:/Users/HP/.gemini/antigravity/brain/86a06ac4-3212-402a-b7a3-b36771783c5d/scratch/phase10-screenshots"
);

async function seedPhase10ShortsCycle(options: {
  count: number;
  completedIndices?: number[];
  currentIndex?: number;
}) {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();

  const channelId = "UC_p10_test_channel_001";
  const { data: creator, error: cErr } = await admin
    .from("creators")
    .insert({
      user_id: userId,
      channel_id: channelId,
      title: "Phase 10 Studio",
      handle: "@phase10studio",
      avatar_url: null,
      is_active: true,
    })
    .select()
    .single();
  if (cErr || !creator) throw cErr ?? new Error("Failed to seed creator");

  const videoIds = ["dQw4w9WgXcQ", "jNQXAC9IVRw", "M7lc1UVf-VE", "aqz-KE-bpKQ"];
  const completedSet = new Set(options.completedIndices ?? []);

  const contentRows = [];
  for (let i = 0; i < options.count; i++) {
    const vid = videoIds[i % videoIds.length]!;
    const done = completedSet.has(i);
    const { data: content, error: ciErr } = await admin
      .from("content_items")
      .insert({
        user_id: userId,
        creator_id: creator.id,
        youtube_video_id: `${vid}`,
        channel_id: channelId,
        creator_title: creator.title,
        creator_handle: creator.handle,
        title: `Phase 10 Short Clip ${i + 1}`,
        published_at: new Date(Date.now() - (i + 1) * 3600_000).toISOString(),
        duration_seconds: 32,
        classification: "verified_short",
        thumbnail_url: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        completed_at: done ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (ciErr || !content) throw ciErr ?? new Error("Failed to seed content item");
    contentRows.push(content);
  }

  const { data: cycle, error: cyErr } = await admin
    .from("cycles")
    .insert({
      user_id: userId,
      feed_mode: "shorts_only",
      target_count: options.count,
      completed_count: completedSet.size,
      current_index: options.currentIndex ?? 0,
      status: "active",
      idempotency_key: `p10-${Date.now()}-${Math.random()}`,
      window_start_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
    })
    .select()
    .single();
  if (cyErr || !cycle) throw cyErr ?? new Error("Failed to seed cycle");

  for (let i = 0; i < contentRows.length; i++) {
    const done = completedSet.has(i);
    const { error: itemErr } = await admin.from("cycle_items").insert({
      cycle_id: cycle.id,
      user_id: userId,
      content_item_id: contentRows[i]!.id,
      position: i,
      youtube_video_id: contentRows[i]!.youtube_video_id,
      title: contentRows[i]!.title,
      creator_title: creator.title,
      creator_handle: creator.handle,
      duration_seconds: 32,
      classification: "verified_short",
      thumbnail_url: contentRows[i]!.thumbnail_url,
      watch_percent: done ? 100 : 0,
      covered_seconds: done ? 28 : 0,
      played_ranges: done ? [[0, 28]] : [],
      status: done ? "completed" : "pending",
      is_completed: done,
      completed_at: done ? new Date().toISOString() : null,
    });
    if (itemErr) throw itemErr;
  }

  return { userId, cycleId: cycle.id };
}

test.describe("Phase 10 Polish & Playback Controls (Intent_test)", () => {
  test("Item 1: Zero horizontal overflow on mobile 320/360/390/430px across all routes", async ({
    page,
  }) => {
    await seedPhase10ShortsCycle({ count: 4, completedIndices: [0], currentIndex: 1 });

    const widths = [320, 360, 390, 430] as const;
    const routes = ["/", "/shorts", "/videos", "/games", "/settings"] as const;

    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of routes) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(350);

        const overflowCheck = await page.evaluate(() => {
          const clientWidth = document.documentElement.clientWidth;
          const scrollWidth = document.documentElement.scrollWidth;
          const offenders: string[] = [];

          for (const el of document.querySelectorAll("*")) {
            const style = getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden") continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;

            // Ignore elements strictly inside an intentional overflow-x: auto scroller
            let ancestor: HTMLElement | null = el.parentElement;
            let inScroller = false;
            while (ancestor && ancestor !== document.body) {
              const aStyle = getComputedStyle(ancestor);
              if (aStyle.overflowX === "auto" || aStyle.overflowX === "scroll") {
                inScroller = true;
                break;
              }
              ancestor = ancestor.parentElement;
            }
            if (inScroller) continue;

            if (rect.right > clientWidth + 1 || rect.left < -1) {
              offenders.push(
                `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} [left=${Math.round(rect.left)}, right=${Math.round(rect.right)} > ${clientWidth}]`
              );
            }
          }

          return { clientWidth, scrollWidth, offenders: offenders.slice(0, 8) };
        });

        expect(
          overflowCheck.scrollWidth,
          `scrollWidth overflow on ${route} @ ${width}px`
        ).toBeLessThanOrEqual(overflowCheck.clientWidth);
        expect(
          overflowCheck.offenders,
          `Wide elements on ${route} @ ${width}px: ${overflowCheck.offenders.join(", ")}`
        ).toEqual([]);
      }
    }
  });

  test("Item 2: Portal bottom dock stays fixed across scroll positions on mobile routes", async ({
    page,
  }) => {
    await ensureSeededE2EUser();
    await page.setViewportSize({ width: 390, height: 640 });

    for (const route of ["/", "/videos", "/games", "/settings"] as const) {
      await page.goto(route, { waitUntil: "networkidle" });
      const dockNav = page.getByRole("navigation", { name: "Primary mobile dock" });
      await expect(dockNav).toBeVisible();

      const mountedUnderBody = await dockNav.evaluate((el) => {
        const portalWrap = el.closest("[data-testid='mobile-dock-portal']");
        return !!portalWrap && portalWrap.parentElement === document.body;
      });
      expect(mountedUnderBody, `Expected dock portal directly under body on ${route}`).toBe(true);

      const topBox = (await dockNav.boundingBox())!;
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
      await page.waitForTimeout(100);
      const midBox = (await dockNav.boundingBox())!;
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(100);
      const botBox = (await dockNav.boundingBox())!;

      expect(Math.abs(midBox.y - topBox.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(botBox.y - topBox.y)).toBeLessThanOrEqual(2);
    }
  });

  test("Item 3: Settings uses one consistent primary accent color and unified copy", async ({
    page,
  }) => {
    const { userId } = await ensureSeededE2EUser();
    await resetUserTestState(userId);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/settings", { waitUntil: "networkidle" });

    // Consistent copy: "Autoplay next Short" (not "Autoplay on Load") + Default playback speed under Playback
    await expect(page.getByRole("switch", { name: "Autoplay next Short" })).toBeVisible();
    await expect(page.getByText("Autoplay on Load")).toHaveCount(0);
    await expect(page.getByText(/Playback speed/i)).toBeVisible();

    // Verify no mismatched violet or lime utility classes remain inside Settings sections
    const offBrandClasses = await page.evaluate(() => {
      const main = document.querySelector("main");
      if (!main) return [];
      const bad: string[] = [];
      for (const el of main.querySelectorAll("*")) {
        const cls = String(el.className || "");
        if (/games-violet|lime-|A3E635/i.test(cls)) {
          bad.push(cls.slice(0, 80));
        }
      }
      return bad;
    });
    expect(offBrandClasses).toEqual([]);
  });

  test("Item 4: Shorts custom scrubber, 10s skip, speed menu, gestures, and coverage anti-cheat", async ({
    page,
  }) => {
    await seedPhase10ShortsCycle({ count: 2, completedIndices: [], currentIndex: 0 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shorts", { waitUntil: "networkidle" });

    // Scrubber slider, skip buttons, and speed menu present outside the video
    const scrubber = page.getByRole("slider", { name: /Seek video position/i });
    await expect(scrubber).toBeVisible();
    expect((await scrubber.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await expect(page.getByRole("button", { name: /Back 10 seconds/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Forward 10 seconds/i })).toBeVisible();
    const speedBtn = page.getByRole("button", { name: /Playback speed/i });
    await expect(speedBtn).toBeVisible();
    await expect(speedBtn).toContainText("1x");

    // Gesture layer over video: double-click right side -> "+10s", second double-click stacks "+20s"
    const gestureLayer = page.getByTestId("shorts-gesture-layer");
    await expect(gestureLayer).toBeVisible();
    const gBox = (await gestureLayer.boundingBox())!;
    await page.mouse.dblclick(gBox.x + gBox.width * 0.85, gBox.y + gBox.height * 0.5);
    await expect(page.getByTestId("shorts-seek-ripple")).toContainText("+10s");
    await page.mouse.dblclick(gBox.x + gBox.width * 0.85, gBox.y + gBox.height * 0.5);
    await expect(page.getByTestId("shorts-seek-ripple")).toContainText("+20s");

    // Seeking / double-tapping forward must NEVER complete item (still 0 of 2 done)
    await expect(page.getByText("0 of 2 done")).toBeVisible();
  });

  test("Item 5: Last Short Finish always enabled (4/4 direct, 2/4 confirmation + refresh, 0/4 warning)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    // Case A: 2 of 4 completed at last Short -> Finish enabled -> confirmation -> refresh preserves confirmation -> Finish cycle starts cooldown
    await seedPhase10ShortsCycle({ count: 4, completedIndices: [0, 1], currentIndex: 3 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shorts", { waitUntil: "domcontentloaded" });

    const finishBtn = page.getByRole("button", { name: "Finish", exact: true });
    await expect(finishBtn).toBeEnabled();
    await finishBtn.click();

    const confirmText = page.getByText(/Watched 2, skipped 1\. Finish anyway\?/i);
    await expect(confirmText).toBeVisible();
    await expect(
      page.getByText(/Shorts you haven't opened stay available in your next cycle while they are inside their 24-hour window\./i)
    ).toBeVisible();

    // Refresh keeps confirmation dialog open cleanly
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(confirmText).toBeVisible();

    // Keep watching dismisses dialog
    await page.getByRole("button", { name: "Keep watching" }).click();
    await expect(confirmText).toBeHidden();

    // Confirm Finish cycle -> enters Cooldown directly
    await finishBtn.click();
    await page.getByRole("button", { name: "Finish cycle", exact: true }).click();
    await expect(page.getByText(/Resting between cycles/i).first()).toBeVisible({ timeout: 10000 });

    // Case B: 0 of 4 completed -> still allowed with clear cooldown warning
    await seedPhase10ShortsCycle({ count: 4, completedIndices: [], currentIndex: 3 });
    await page.goto("/shorts", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await expect(page.getByText(/Watched 0, skipped 1\. Finish anyway\?/i)).toBeVisible();
    await page.getByRole("button", { name: "Finish cycle", exact: true }).click();
    await expect(page.getByText(/Resting between cycles/i).first()).toBeVisible({ timeout: 10000 });

    // Case C: 4 of 4 completed -> ends cycle directly (no confirmation dialog)
    await seedPhase10ShortsCycle({ count: 4, completedIndices: [0, 1, 2, 3], currentIndex: 3 });
    await page.goto("/shorts", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await expect(page.getByText(/Finish anyway\?/i)).toHaveCount(0);
    await expect(page.getByText(/Resting between cycles/i).first()).toBeVisible({ timeout: 10000 });
  });

  test("Captures Phase 10 Settings & Shorts screenshots at 390, 768, 1440 Light & Dark", async ({
    page,
  }) => {
    fs.mkdirSync(PHASE10_SCREENSHOT_DIR, { recursive: true });
    const viewports = [
      { name: "390", width: 390, height: 844, isMobile: true },
      { name: "768", width: 768, height: 1024, isMobile: false },
      { name: "1440", width: 1440, height: 900, isMobile: false },
    ];

    await seedPhase10ShortsCycle({ count: 4, completedIndices: [0], currentIndex: 1 });
    for (const routeSpec of [
      { path: "/settings", name: "settings" },
      { path: "/shorts", name: "shorts" },
    ]) {
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.context().addCookies([
          { name: "intent-theme", value: "light", url: "http://localhost:3100" },
        ]);
        await page.goto(routeSpec.path, { waitUntil: "domcontentloaded" });
        await page.evaluate(() => localStorage.setItem("intent-theme", "light"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(350);
        await page.screenshot({
          path: path.join(PHASE10_SCREENSHOT_DIR, `${routeSpec.name}-${vp.name}-light.png`),
        });

        await page
          .getByTestId(vp.isMobile ? "theme-toggle-mobile" : "theme-toggle-desktop")
          .click();
        await page.waitForTimeout(300);
        await page.screenshot({
          path: path.join(PHASE10_SCREENSHOT_DIR, `${routeSpec.name}-${vp.name}-dark.png`),
        });
      }
    }
  });
});
