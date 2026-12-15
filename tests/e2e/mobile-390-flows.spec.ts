import { expect, test } from "@playwright/test";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  resetUserTestState,
} from "./helpers/testEnv";

async function seedMobileShortsCycle(options: {
  count: number;
  completedIndices?: number[];
  skippedIndices?: number[];
  currentIndex?: number;
}) {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();

  const channelId = "UC_mobile390_channel_001";
  const { data: creator, error: cErr } = await admin
    .from("creators")
    .insert({
      user_id: userId,
      channel_id: channelId,
      title: "Mobile 390 Studio",
      handle: "@mobile390studio",
      is_active: true,
    })
    .select()
    .single();
  if (cErr || !creator) throw cErr ?? new Error("Failed to seed creator");

  const defaultVideos = ["0PFOp-3L1mE", "M7lc1UVf-VE", "aqz-KE-bpKQ", "jNQXAC9IVRw", "YE7VzlLtp-4"];
  const completedSet = new Set(options.completedIndices ?? []);
  const skippedSet = new Set(options.skippedIndices ?? []);

  const contentRows = [];
  for (let i = 0; i < options.count; i++) {
    const vid = defaultVideos[i % defaultVideos.length]!;
    const uniqueVid = i < defaultVideos.length ? vid : `${vid}_${i}`;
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
        title: `Mobile 390 Short ${i + 1}`,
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
      idempotency_key: `m390-${Date.now()}-${Math.random()}`,
      window_start_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
    })
    .select()
    .single();
  if (cyErr || !cycle) throw cyErr ?? new Error("Failed to seed cycle");

  for (let i = 0; i < contentRows.length; i++) {
    const isComp = completedSet.has(i);
    const isSkip = !isComp && skippedSet.has(i);
    const { error: itemErr } = await admin.from("cycle_items").insert({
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
    });
    if (itemErr) throw itemErr;
  }

  return { userId, cycleId: cycle.id, admin };
}

test.describe("Mobile 390px touch flows: routes, dock, rapid taps & mid-cycle reload", () => {
  test("Shorts, Videos, Games & Settings have fixed dock and zero horizontal scroll at 390px", async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    test.skip(!isMobile, "Runs under 390px touch mobile project");
    await page.setViewportSize({ width: 390, height: 844 });

    await seedMobileShortsCycle({ count: 4, currentIndex: 0 });

    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    const checks: Array<{ route: string; verifyReady: () => Promise<void> }> = [
      {
        route: "/shorts",
        verifyReady: async () => {
          await expect(page.getByText(/Watching 1 of 4/i).first()).toBeVisible({ timeout: 15000 });
          await expect(page.getByTestId("shorts-mobile-player-frame")).toBeVisible();
          await expect(page.getByTestId("shorts-mobile-controls")).toBeVisible();
        },
      },
      {
        route: "/videos",
        verifyReady: async () => {
          await expect(page.getByLabel("Daily video tickets")).toBeVisible({ timeout: 15000 });
        },
      },
      {
        route: "/games",
        verifyReady: async () => {
          await expect(page.getByLabel("Daily attempt tokens")).toBeVisible({ timeout: 15000 });
        },
      },
      {
        route: "/settings",
        verifyReady: async () => {
          await expect(page.getByLabel("Cycle and timezone settings")).toBeVisible({ timeout: 15000 });
        },
      },
    ];

    for (const { route, verifyReady } of checks) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await verifyReady();
      await page.waitForTimeout(250);

      const dockNav = page.getByRole("navigation", { name: "Primary mobile dock" });
      await expect(dockNav).toBeVisible();

      const overflow = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const sw = document.documentElement.scrollWidth;
        const wide: string[] = [];
        document.querySelectorAll("*").forEach((el) => {
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") return;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return;
          let anc: HTMLElement | null = el.parentElement;
          while (anc && anc !== document.body) {
            const acs = getComputedStyle(anc);
            if (acs.overflowX === "auto" || acs.overflowX === "scroll") return;
            anc = anc.parentElement;
          }
          if (r.right > vw + 1 || r.left < -1) {
            wide.push(`${el.tagName}.${String(el.className).slice(0, 32)}:${Math.round(r.right)}>${vw}`);
          }
        });
        return { vw, sw, wide };
      });
      expect(overflow.sw, `scrollWidth <= clientWidth on ${route}`).toBeLessThanOrEqual(overflow.vw);
      expect(overflow.wide, `No overflowing elements on ${route}`).toEqual([]);

      const initialBox = (await dockNav.boundingBox())!;
      expect(initialBox.y).toBeGreaterThan(600);

      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(100);
      const bottomBox = (await dockNav.boundingBox())!;
      expect(Math.abs(bottomBox.y - initialBox.y)).toBeLessThanOrEqual(2);

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(100);
      const topBox = (await dockNav.boundingBox())!;
      expect(Math.abs(topBox.y - initialBox.y)).toBeLessThanOrEqual(2);
    }

    expect(consoleErrors).toEqual([]);
  });

  test("Rapid repeated taps on Next skip exactly one Short per item", async ({ page, isMobile }) => {
    test.skip(!isMobile, "Runs under 390px touch mobile project");
    await page.setViewportSize({ width: 390, height: 844 });

    const { cycleId, admin } = await seedMobileShortsCycle({ count: 5, currentIndex: 0 });

    let skipRpcCalls = 0;
    page.on("request", (req) => {
      if (req.url().includes("/rest/v1/rpc/skip_short")) {
        skipRpcCalls += 1;
      }
    });

    await page.goto("/shorts", { waitUntil: "networkidle" });
    await expect(page.getByText(/Watching 1 of 5/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/0 of 5 done/i).first()).toBeVisible();

    const controls = page.getByTestId("shorts-mobile-controls");
    const nextBtn = controls.getByRole("button", { name: "Next short" });
    await expect(nextBtn).toBeVisible();

    // Burst 1: 3 rapid taps while Short #1 is current -> must skip only Short #1 -> Short #2
    await Promise.all([nextBtn.tap(), nextBtn.tap(), nextBtn.tap()]);

    await expect(page.getByText(/Watching 2 of 5/i).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/1 of 5 done/i).first()).toBeVisible();
    await expect(page.getByText(/0 watched · 1 skipped/i).first()).toBeVisible();
    expect(skipRpcCalls).toBe(1);

    // Burst 2: 3 rapid taps while Short #2 is current -> must skip only Short #2 -> Short #3
    await Promise.all([nextBtn.tap(), nextBtn.tap(), nextBtn.tap()]);

    await expect(page.getByText(/Watching 3 of 5/i).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/2 of 5 done/i).first()).toBeVisible();
    await expect(page.getByText(/0 watched · 2 skipped/i).first()).toBeVisible();
    expect(skipRpcCalls).toBe(2);

    const { data: cycleRow, error: cyErr } = await admin
      .from("cycles")
      .select("completed_count, skipped_count, current_index, status")
      .eq("id", cycleId)
      .single();
    expect(cyErr).toBeNull();
    expect(cycleRow?.completed_count).toBe(0);
    expect(cycleRow?.skipped_count).toBe(2);
    expect(cycleRow?.current_index).toBe(2);
    expect(cycleRow?.status).toBe("active");
  });

  test("Refreshing in the middle of a cycle preserves position, counters, and mobile layout", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Runs under 390px touch mobile project");
    await page.setViewportSize({ width: 390, height: 844 });

    // Start on Short #2 with Short #1 already completed
    const { cycleId, admin } = await seedMobileShortsCycle({
      count: 5,
      completedIndices: [0],
      currentIndex: 1,
    });

    await page.goto("/shorts", { waitUntil: "networkidle" });
    await expect(page.getByText(/Watching 2 of 5/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/1 of 5 done/i).first()).toBeVisible();
    await expect(page.getByText(/1 watched · 0 skipped/i).first()).toBeVisible();

    // Skip Short #2 by tap to reach middle of cycle (Short #3)
    const nextBtn = page.getByTestId("shorts-mobile-controls").getByRole("button", { name: "Next short" });
    await nextBtn.tap();

    await expect(page.getByText(/Watching 3 of 5/i).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/2 of 5 done/i).first()).toBeVisible();
    await expect(page.getByText(/1 watched · 1 skipped/i).first()).toBeVisible();

    const { data: beforeReload } = await admin
      .from("cycles")
      .select("completed_count, skipped_count, current_index, status")
      .eq("id", cycleId)
      .single();
    expect(beforeReload).toMatchObject({
      completed_count: 1,
      skipped_count: 1,
      current_index: 2,
      status: "active",
    });

    // Reload mid-cycle
    await page.reload({ waitUntil: "networkidle" });

    await expect(page.getByText(/Watching 3 of 5/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/2 of 5 done/i).first()).toBeVisible();
    await expect(page.getByText(/1 watched · 1 skipped/i).first()).toBeVisible();
    await expect(page.getByTestId("shorts-mobile-player-frame")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary mobile dock" })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(overflow).toBe(true);
  });
});
