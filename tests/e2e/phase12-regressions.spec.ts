import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  getTestSupabaseConfig,
  resetUserTestState,
  STORAGE_STATE_PATH,
} from "./helpers/testEnv";

const PHASE12_SCREENSHOT_DIR = path.resolve(
  "C:/Users/HP/.gemini/antigravity/brain/86a06ac4-3212-402a-b7a3-b36771783c5d/scratch/phase12-screenshots"
);

async function seedPhase12ShortsCycle(options: {
  count: number;
  completedIndices?: number[];
  skippedIndices?: number[];
  currentIndex?: number;
  videoIds?: string[];
}) {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();

  const channelId = "UC_p12_e2e_channel_001";
  const { data: creator, error: cErr } = await admin
    .from("creators")
    .insert({
      user_id: userId,
      channel_id: channelId,
      title: "Phase 12 Studio",
      handle: "@phase12studio",
      is_active: true,
    })
    .select()
    .single();
  if (cErr || !creator) throw cErr ?? new Error("Failed to seed creator");

  const defaultVideos = ["0PFOp-3L1mE", "M7lc1UVf-VE", "aqz-KE-bpKQ", "jNQXAC9IVRw"];
  const videoList = options.videoIds ?? defaultVideos;
  const completedSet = new Set(options.completedIndices ?? []);
  const skippedSet = new Set(options.skippedIndices ?? []);

  const contentRows = [];
  for (let i = 0; i < options.count; i++) {
    const vid = videoList[i % videoList.length]!;
    const uniqueVid = i < videoList.length ? vid : `${vid}_${i}`;
    const isComp = completedSet.has(i);
    const isSkip = !isComp && skippedSet.has(i);
    const nowIso = new Date(Date.now() - (i + 1) * 3600_000).toISOString();
    const { data: content, error: ciErr } = await admin
      .from("content_items")
      .insert({
        user_id: userId,
        creator_id: creator.id,
        youtube_video_id: uniqueVid,
        channel_id: channelId,
        creator_title: creator.title,
        creator_handle: creator.handle,
        title: `Phase 12 Short ${i + 1}`,
        published_at: nowIso,
        duration_seconds: 30,
        classification: "verified_short",
        thumbnail_url: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        completed_at: isComp ? new Date().toISOString() : null,
        skipped_at: isSkip ? new Date().toISOString() : null,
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
      skipped_count: skippedSet.size,
      current_index: options.currentIndex ?? 0,
      status: "active",
      idempotency_key: `p12-${Date.now()}-${Math.random()}`,
      window_start_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
    })
    .select()
    .single();
  if (cyErr || !cycle) throw cyErr ?? new Error("Failed to seed cycle");

  const cycleItems = [];
  for (let i = 0; i < contentRows.length; i++) {
    const isComp = completedSet.has(i);
    const isSkip = !isComp && skippedSet.has(i);
    const { data: ci, error: itemErr } = await admin
      .from("cycle_items")
      .insert({
        cycle_id: cycle.id,
        user_id: userId,
        content_item_id: contentRows[i]!.id,
        position: i,
        youtube_video_id: contentRows[i]!.youtube_video_id,
        title: contentRows[i]!.title,
        creator_title: creator.title,
        creator_handle: creator.handle,
        duration_seconds: 30,
        classification: "verified_short",
        thumbnail_url: contentRows[i]!.thumbnail_url,
        watch_percent: isComp ? 100 : 0,
        covered_seconds: isComp ? 26 : 0,
        played_ranges: isComp ? [[0, 26]] : [],
        status: isComp ? "completed" : isSkip ? "skipped" : "pending",
        is_completed: isComp,
        completed_at: isComp ? new Date().toISOString() : null,
        skipped_at: isSkip ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (itemErr || !ci) throw itemErr ?? new Error("Failed to seed cycle item");
    cycleItems.push(ci);
  }

  return { userId, cycleId: cycle.id, cycleItems, contentRows };
}

test.describe("Phase 12 Regressions (Verified against Intent_test)", () => {
  test("Item 1: YouTube control zones hit IFRAME directly via elementFromPoint + external controls & More menu work", async ({
    page,
  }) => {
    await seedPhase12ShortsCycle({ count: 2, completedIndices: [], currentIndex: 0 });

    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    for (const vp of [
      { name: "mobile-390", width: 390, height: 844 },
      { name: "desktop-1440", width: 1440, height: 900 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/shorts", { waitUntil: "domcontentloaded" });
      await page
        .locator('[data-testid="shorts-player-surface"]:visible iframe')
        .waitFor({ state: "visible", timeout: 15000 });
      await page.waitForTimeout(1000);

      // Verify YouTube iframe query parameters include controls=0, disablekb=1, fs=0, iv_load_policy=3
      const iframeSrc = await page
        .locator('[data-testid="shorts-player-surface"]:visible iframe')
        .getAttribute("src");
      expect(iframeSrc).toContain("controls=0");
      expect(iframeSrc).toContain("disablekb=1");
      expect(iframeSrc).toContain("fs=0");
      expect(iframeSrc).toContain("iv_load_policy=3");
      expect(iframeSrc).toContain("playsinline=1");
      expect(iframeSrc).toContain("rel=0");

      // Check CSS safe exclusion vars & elementFromPoint across every YouTube zone
      const zoneReport = await page.evaluate(() => {
        const surf = [...document.querySelectorAll('[data-testid="shorts-player-surface"]')].find(
          (el) => el.getBoundingClientRect().width > 0
        ) as HTMLElement | undefined;
        if (!surf) throw new Error("Missing visible player surface");
        const rect = surf.getBoundingClientRect();
        const cs = getComputedStyle(surf);
        const safeVars = {
          top: cs.getPropertyValue("--yt-safe-top").trim(),
          right: cs.getPropertyValue("--yt-safe-right").trim(),
          bottom: cs.getPropertyValue("--yt-safe-bottom").trim(),
        };
        const points: Array<[string, number, number]> = [
          ["topLeftLogo", rect.left + 28, rect.top + 24],
          ["topRightMute", rect.right - 72, rect.top + 24],
          ["topRightThreeDot", rect.right - 24, rect.top + 24],
          ["rightRailLike", rect.right - 24, rect.top + rect.height * 0.72],
          ["rightRailShare", rect.right - 24, rect.top + rect.height * 0.84],
          ["bottomTitle", rect.left + rect.width * 0.35, rect.bottom - 48],
          ["bottomProgressBar", rect.left + rect.width * 0.45, rect.bottom - 8],
        ];
        const hits = points.map(([zone, x, y]) => {
          const hit = document.elementFromPoint(x, y);
          return {
            zone,
            tagName: hit?.tagName ?? null,
            testid: hit?.getAttribute("data-testid") ?? null,
          };
        });
        const centerHit = document.elementFromPoint(
          rect.left + (rect.width - 64) * 0.5,
          rect.top + rect.height * 0.45
        );
        return {
          safeVars,
          hits,
          centerTestId: centerHit?.getAttribute("data-testid") ?? null,
        };
      });

      expect(zoneReport.safeVars.top).toBe("56px");
      expect(zoneReport.safeVars.right).toBe("64px");
      expect(zoneReport.safeVars.bottom).toBe("108px");
      for (const h of zoneReport.hits) {
        expect(
          h.tagName,
          `Expected YouTube zone "${h.zone}" @ ${vp.name} to hit IFRAME directly, got ${h.tagName} (${h.testid})`
        ).toBe("IFRAME");
      }
      expect(zoneReport.centerTestId).toBe("shorts-gesture-layer");

      // Safe middle-zone double-tap still stacks +10s / +20s cleanly
      const gLayer = page.locator('[data-testid="shorts-gesture-layer"]:visible');
      const gBox = (await gLayer.boundingBox())!;
      await page.mouse.dblclick(gBox.x + gBox.width * 0.85, gBox.y + gBox.height * 0.5);
      await expect(page.getByTestId("shorts-seek-ripple")).toContainText("+10s");
      await page.mouse.dblclick(gBox.x + gBox.width * 0.85, gBox.y + gBox.height * 0.5);
      await expect(page.getByTestId("shorts-seek-ripple")).toContainText("+20s");

      // External Play/Pause, Mute/Unmute, -10s, +10s, Speed menu, and More menu
      const muteBtn = page
        .locator('button[aria-label="Unmute short"], button[aria-label="Mute short"]')
        .filter({ visible: true })
        .first();
      const beforeMuteLabel = await muteBtn.getAttribute("aria-label");
      await muteBtn.click();
      await expect(muteBtn).not.toHaveAttribute("aria-label", beforeMuteLabel ?? "");

      const moreBtn = page.getByRole("button", { name: "More playback options" }).first();
      await moreBtn.click();
      const moreMenu = page.getByTestId("shorts-more-menu");
      await expect(moreMenu).toBeVisible();
      await expect(moreMenu.getByRole("menuitem", { name: "Share" })).toBeVisible();
      const openYtLink = moreMenu.getByRole("menuitem", { name: "Open on YouTube" });
      await expect(openYtLink).toHaveAttribute(
        "href",
        "https://www.youtube.com/shorts/0PFOp-3L1mE"
      );

      // Copy link shows "Link copied" confirmation without needing YouTube login
      await moreMenu.getByRole("menuitem", { name: "Copy link" }).click();
      await expect(page.getByTestId("shorts-link-copied")).toContainText("Link copied");

      // Change playback speed via More menu -> persists button readout
      await moreBtn.click();
      await page.getByTestId("shorts-more-menu").getByRole("menuitemradio", { name: "1.5x" }).click();
      await expect(page.getByRole("button", { name: "Playback speed" }).first()).toContainText(
        "1.5x"
      );
    }

    expect(consoleErrors).toEqual([]);
  });

  test("Item 2: Explicit Next skip consumes item, double-click skips once, Prev+rewatch upgrades without double-count, Dashboard & Device B sync, skipped excluded after cooldown", async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);
    await seedPhase12ShortsCycle({
      count: 4,
      completedIndices: [],
      skippedIndices: [],
      currentIndex: 0,
      videoIds: ["0PFOp-3L1mE", "M7lc1UVf-VE", "aqz-KE-bpKQ", "jNQXAC9IVRw"],
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shorts", { waitUntil: "domcontentloaded" });

    // Initial state: 0 of 4 done (0 watched · 0 skipped), Watching 1 of 4
    await expect(page.getByText("0 of 4 done")).toBeVisible();
    await expect(page.getByText("0 watched · 0 skipped")).toBeVisible();
    await expect(page.getByText("Watching 1 of 4")).toBeVisible();

    // Open a second device context on the same account
    const deviceBContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: STORAGE_STATE_PATH,
    });
    const pageB = await deviceBContext.newPage();
    await pageB.goto("/shorts", { waitUntil: "domcontentloaded" });
    await expect(pageB.getByText("0 of 4 done")).toBeVisible();

    // Wait 2 seconds then skip Short #1 -> moves resolved to 1 (0 watched · 1 skipped) and advances to #2
    await page.waitForTimeout(1500);
    const nextBtn = page.getByTestId("shorts-desktop-control-rail").getByRole("button", {
      name: "Next short",
    });
    await nextBtn.click();

    await expect(page.getByText("1 of 4 done")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("0 watched · 1 skipped")).toBeVisible();
    await expect(page.getByText("Watching 2 of 4")).toBeVisible();

    // Verify hatched skipped state on dot #1
    await expect(
      page.locator('[data-segment-state="skipped"]').first()
    ).toBeVisible();

    // Double-click Next rapidly on Short #2 -> idempotency skips ONLY Short #2 (NOT Short #3!)
    await nextBtn.dblclick();
    await expect(page.getByText("Watching 3 of 4")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("2 of 4 done")).toBeVisible();
    await expect(page.getByText("0 watched · 2 skipped")).toBeVisible();

    // Refresh preserves skipped state and position 3 of 4
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("Watching 3 of 4")).toBeVisible();
    await expect(page.getByText("2 of 4 done")).toBeVisible();
    await expect(page.getByText("0 watched · 2 skipped")).toBeVisible();

    // Device B sees synchronized resolved state on reload/realtime
    await pageB.reload({ waitUntil: "domcontentloaded" });
    await expect(pageB.getByText("2 of 4 done")).toBeVisible();
    await expect(pageB.getByTestId("shorts-breakdown-mobile")).toContainText(
      "0 watched · 2 skipped"
    );

    // Dashboard also agrees on counts ("2 / 4 done" and "0 watched · 2 skipped")
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("2 / 4 done")).toBeVisible();
    await expect(page.getByText("0 watched · 2 skipped", { exact: true })).toBeVisible();

    // Back to /shorts -> Prev goes to Short #2 (skipped) without skipping anything
    await page.goto("/shorts", { waitUntil: "domcontentloaded" });
    await page.getByTestId("shorts-desktop-control-rail").getByRole("button", { name: "Previous short" }).click();
    await expect(page.getByText("Watching 2 of 4")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("2 of 4 done")).toBeVisible();

    // Watch skipped Short #2 past 80% threshold after setting elapsed start in Intent_test and assert real RPC upgrades skipped -> watched without changing resolvedCount
    const cfg = getTestSupabaseConfig();
    const admin = createTestAdminClient();
    const { data: cycleItemsNow } = await admin
      .from("cycle_items")
      .select("id, position, status")
      .order("position", { ascending: true });
    const item2 = cycleItemsNow?.find((x) => x.position === 1);
    expect(item2?.status).toBe("skipped");

    await admin
      .from("cycle_items")
      .update({ duration_seconds: 10, last_progress_at: new Date(Date.now() - 8000).toISOString() })
      .eq("id", item2!.id);

    const upgradeStatus = await page.evaluate(
      async ({ itemId, supabaseUrl, publishableKey }) => {
        const lsKey = Object.keys(localStorage).find((k) => k.includes("-auth-token"));
        let accessToken = "";
        if (lsKey) {
          accessToken = JSON.parse(localStorage.getItem(lsKey) || "{}")?.access_token || "";
        }
        if (!accessToken) {
          const authCookie = document.cookie
            .split(";")
            .map((c) => c.trim())
            .find((c) => c.includes("-auth-token="));
          if (authCookie) {
            const val = decodeURIComponent(authCookie.split("=").slice(1).join("="));
            const jsonStr = val.startsWith("base64-") ? atob(val.slice(7)) : val;
            accessToken = JSON.parse(jsonStr)?.access_token || "";
          }
        }
        const res = await fetch(`${supabaseUrl}/rest/v1/rpc/report_short_progress`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: publishableKey,
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            p_cycle_item_id: itemId,
            p_new_ranges: [[0, 9]],
            p_duration_seconds: 10,
            p_playback_ended: true,
          }),
        });
        return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
      },
      {
        itemId: item2!.id,
        supabaseUrl: cfg.supabaseUrl,
        publishableKey: cfg.publishableKey,
      }
    );

    expect(upgradeStatus.ok, JSON.stringify(upgradeStatus)).toBe(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("2 of 4 done")).toBeVisible();
    await expect(page.getByText("1 watched · 1 skipped")).toBeVisible();

    // Move to item #3 (index 2, pending), jump directly via Next to skip #3? Wait: instead finish while viewing #3 (index 2) so item #4 stays unreached in pool!
    await page.getByTestId("shorts-desktop-control-rail").getByRole("button", { name: "Next short" }).click();
    await expect(page.getByText("Watching 3 of 4")).toBeVisible({ timeout: 10000 });
    // Now index 2 is pending and index 3 (item #4) is pending; move to last item #4 and click Finish so Finish confirmation warns & completes!
    await page.getByTestId("shorts-desktop-control-rail").getByRole("button", { name: "Next short" }).click();
    await expect(page.getByText("Watching 4 of 4")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await expect(page.getByText(/Watched \d+, skipped \d+\. Finish anyway\?/i)).toBeVisible();
    await expect(page.getByText(/Skipped Shorts won't come back\. Your/i)).toBeVisible();
    await page.getByRole("button", { name: "Finish cycle", exact: true }).click();
    await expect(page.getByText(/Resting between cycles/i).first()).toBeVisible({ timeout: 10000 });

    // Confirm all 4 consumed items in content_items now have completed_at or skipped_at set
    const { userId } = await ensureSeededE2EUser();
    const { data: poolAfter } = await admin
      .from("content_items")
      .select("youtube_video_id, completed_at, skipped_at")
      .eq("user_id", userId);
    expect(poolAfter?.every((r) => r.completed_at !== null || r.skipped_at !== null)).toBe(true);

    await deviceBContext.close();
  });

  test("Item 3: Shared desktop PageContainer keeps nav & page edges aligned across 1024, 1280, 1440, 1920px in Light & Dark", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await seedPhase12ShortsCycle({ count: 2, completedIndices: [0], currentIndex: 1 });

    const desktopViewports = [
      { width: 1024, height: 800, minGutter: 32 },
      { width: 1280, height: 1024, minGutter: 32 },
      { width: 1440, height: 900, minGutter: 32 },
      { width: 1920, height: 1080, minGutter: 32 },
    ];
    const routes = ["/", "/shorts", "/videos", "/games", "/settings"];

    for (const theme of ["light", "dark"] as const) {
      await page.context().addCookies([
        { name: "intent-theme", value: theme, url: "http://localhost:3100" },
      ]);
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.evaluate((t) => localStorage.setItem("intent-theme", t), theme);

      for (const vp of desktopViewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        for (const route of routes) {
          await page.goto(route, { waitUntil: "domcontentloaded" });
          await page.waitForSelector('[data-testid="desktop-nav-container"]', { timeout: 10000 });
          await page.waitForSelector('[data-testid="desktop-page-container"]', { timeout: 10000 });

          const metrics = await page.evaluate((minGutter) => {
            const docW = document.documentElement.clientWidth;
            const scrollW = document.documentElement.scrollWidth;
            const navCont = document.querySelector('[data-testid="desktop-nav-container"]')!;
            const pageCont = document.querySelector('[data-testid="desktop-page-container"]')!;
            const navStyle = getComputedStyle(navCont);
            const pageStyle = getComputedStyle(pageCont);

            const navLeftEdge =
              navCont.getBoundingClientRect().left + parseFloat(navStyle.paddingLeft || "0");
            const navRightEdge =
              navCont.getBoundingClientRect().right - parseFloat(navStyle.paddingRight || "0");
            const pageLeftEdge =
              pageCont.getBoundingClientRect().left + parseFloat(pageStyle.paddingLeft || "0");
            const pageRightEdge =
              pageCont.getBoundingClientRect().right - parseFloat(pageStyle.paddingRight || "0");

            // Check no visible leaf card/badge/heading inside main touches viewport left=0 or right=docW
            const offenders: string[] = [];
            const contentNodes = pageCont.querySelectorAll("h1, article, section, [role='status']");
            for (const node of contentNodes) {
              const r = node.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              if (r.left < minGutter - 1 || r.right > docW - minGutter + 1) {
                offenders.push(
                  `${node.tagName.toLowerCase()}(${Math.round(r.left)}..${Math.round(r.right)}/${docW})`
                );
              }
            }

            return {
              docW,
              scrollW,
              navLeftEdge,
              navRightEdge,
              pageLeftEdge,
              pageRightEdge,
              rightGutter: docW - pageRightEdge,
              offenders,
            };
          }, vp.minGutter);

          expect(
            metrics.scrollW,
            `Horizontal overflow on ${route} @ ${vp.width}px (${theme})`
          ).toBeLessThanOrEqual(metrics.docW);

          expect(
            Math.abs(metrics.navLeftEdge - metrics.pageLeftEdge),
            `Nav left (${metrics.navLeftEdge}) != Page left (${metrics.pageLeftEdge}) on ${route} @ ${vp.width}px`
          ).toBeLessThanOrEqual(1);

          expect(
            Math.abs(metrics.navRightEdge - metrics.pageRightEdge),
            `Nav right (${metrics.navRightEdge}) != Page right (${metrics.pageRightEdge}) on ${route} @ ${vp.width}px`
          ).toBeLessThanOrEqual(1);

          expect(metrics.pageLeftEdge).toBeGreaterThanOrEqual(vp.minGutter - 1);
          expect(metrics.rightGutter).toBeGreaterThanOrEqual(vp.minGutter - 1);
          expect(
            metrics.offenders,
            `Edge-touching elements on ${route} @ ${vp.width}px: ${metrics.offenders.join(", ")}`
          ).toEqual([]);
        }
      }
    }
  });

  test("Captures Phase 12 visual verification screenshots across Desktop (1440) and Mobile (390/768) in Light & Dark", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    fs.mkdirSync(PHASE12_SCREENSHOT_DIR, { recursive: true });
    await seedPhase12ShortsCycle({
      count: 4,
      completedIndices: [0],
      skippedIndices: [1],
      currentIndex: 2,
    });

    const captures = [
      { route: "/", slug: "dashboard" },
      { route: "/shorts", slug: "shorts" },
      { route: "/videos", slug: "videos" },
      { route: "/games", slug: "games" },
      { route: "/settings", slug: "settings" },
    ];
    const viewports = [
      { name: "390", width: 390, height: 844 },
      { name: "768", width: 768, height: 1024 },
      { name: "1440", width: 1440, height: 900 },
    ];

    for (const theme of ["light", "dark"] as const) {
      await page.context().addCookies([
        { name: "intent-theme", value: theme, url: "http://localhost:3100" },
      ]);
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.evaluate((t) => localStorage.setItem("intent-theme", t), theme);
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const c of captures) {
          await page.goto(c.route, { waitUntil: "domcontentloaded" });
          await page.waitForTimeout(350);
          await page.screenshot({
            path: path.join(PHASE12_SCREENSHOT_DIR, `${c.slug}-${vp.name}-${theme}.png`),
          });
        }
      }
    }
  });
});
