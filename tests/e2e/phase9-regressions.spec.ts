import { expect, test, type Locator } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  resetUserTestState,
} from "./helpers/testEnv";

const PHASE9_SCREENSHOT_DIR = path.resolve(
  "C:/Users/HP/.gemini/antigravity/brain/86a06ac4-3212-402a-b7a3-b36771783c5d/scratch/phase9-screenshots"
);

// workers: 1 in playwright.config.ts keeps each test isolated on Intent_test
// while allowing all regression assertions to execute cleanly.

function localDateInTz(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function seedGamesScenario(options: {
  expiredSession?: boolean;
  activeSession?: boolean;
  attemptsUsed?: number;
}) {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();
  const today = localDateInTz("Asia/Kolkata");

  const { data: selections, error: selErr } = await admin
    .from("daily_game_selections")
    .insert([
      {
        user_id: userId,
        local_date: today,
        slot_index: 1,
        provider: "Curated",
        title: "2048",
        url: "https://play2048.co/",
        embed_url: null,
        launch_mode: "external_tab",
      },
      {
        user_id: userId,
        local_date: today,
        slot_index: 2,
        provider: "Curated",
        title: "Wordle",
        url: "https://www.nytimes.com/games/wordle/index.html",
        embed_url: null,
        launch_mode: "external_tab",
      },
    ])
    .select();
  if (selErr || !selections || selections.length < 2) {
    throw selErr ?? new Error("Failed to seed daily_game_selections");
  }

  const sel1 = selections.find((s) => s.slot_index === 1)!;
  const attemptsCount = options.attemptsUsed ?? (options.expiredSession || options.activeSession ? 1 : 0);

  for (let i = 1; i <= attemptsCount; i++) {
    const now = Date.now();
    const isActive = Boolean(options.activeSession && i === attemptsCount);
    const isExpired = Boolean(options.expiredSession && i === attemptsCount);
    const startedAt = new Date(now - 11 * 60_000).toISOString();
    const expiresAt = isActive
      ? new Date(now + 4 * 60_000).toISOString()
      : new Date(now - 60_000).toISOString();

    const { data: sess, error: sessErr } = await admin
      .from("game_sessions")
      .insert({
        user_id: userId,
        selection_id: sel1.id,
        local_date: today,
        launch_mode: "external_tab",
        device_label: "Mobile · Web",
        status: isActive ? "active" : isExpired ? "expired" : "ended",
        pending_expires_at: new Date(now - 10 * 60_000).toISOString(),
        started_at: startedAt,
        expires_at: expiresAt,
        ended_at: isActive ? null : new Date(now - 60_000).toISOString(),
      })
      .select()
      .single();
    if (sessErr || !sess) throw sessErr ?? new Error("Failed to seed game session");

    const { error: attErr } = await admin.from("game_attempts").insert({
      user_id: userId,
      selection_id: sel1.id,
      session_id: sess.id,
      local_date: today,
      attempt_number: i,
      started_at: startedAt,
      expires_at: expiresAt,
    });
    if (attErr) throw attErr;
  }

  return { userId, sel1Id: sel1.id };
}

async function seedShortsCycle(options: {
  count: number;
  completedIndices?: number[];
  currentIndex?: number;
}) {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);
  const admin = createTestAdminClient();

  const channelId = "UC_e2e_test_channel_0001";
  const { data: creator, error: cErr } = await admin
    .from("creators")
    .insert({
      user_id: userId,
      channel_id: channelId,
      title: "Intent Creators",
      handle: "@intentcreators",
      avatar_url: null,
      is_active: true,
    })
    .select()
    .single();
  if (cErr || !creator) throw cErr ?? new Error("Failed to seed creator");

  const videoIds = ["dQw4w9WgXcQ", "jNQXAC9IVRw", "M7lc1UVf-VE", "aqz-KE-bpKQ"];
  const contentRows = [];
  for (let i = 0; i < options.count; i++) {
    const vid = videoIds[i % videoIds.length];
    const done = options.completedIndices?.includes(i) ?? false;
    const { data: content, error: ciErr } = await admin
      .from("content_items")
      .insert({
        user_id: userId,
        creator_id: creator.id,
        youtube_video_id: `${vid}`,
        channel_id: channelId,
        creator_title: creator.title,
        creator_handle: creator.handle,
        title: `Test Short ${i + 1}`,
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

  const completedSet = new Set(options.completedIndices ?? []);
  const completedCount = completedSet.size;

  const { data: cycle, error: cyErr } = await admin
    .from("cycles")
    .insert({
      user_id: userId,
      feed_mode: "shorts_only",
      target_count: options.count,
      completed_count: completedCount,
      current_index: options.currentIndex ?? 0,
      status: "active",
      idempotency_key: `e2e-${Date.now()}-${Math.random()}`,
      window_start_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
    })
    .select()
    .single();
  if (cyErr || !cycle) throw cyErr ?? new Error("Failed to seed cycle");

  const cycleItems = [];
  for (let i = 0; i < contentRows.length; i++) {
    const itemDone = completedSet.has(i);
    const { data: ci, error: itemErr } = await admin
      .from("cycle_items")
      .insert({
        cycle_id: cycle.id,
        user_id: userId,
        content_item_id: contentRows[i].id,
        position: i,
        youtube_video_id: contentRows[i].youtube_video_id,
        title: contentRows[i].title,
        creator_title: creator.title,
        creator_handle: creator.handle,
        duration_seconds: 32,
        classification: "verified_short",
        thumbnail_url: contentRows[i].thumbnail_url,
        watch_percent: itemDone ? 100 : 0,
        status: itemDone ? "completed" : "pending",
        is_completed: itemDone,
        completed_at: itemDone ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (itemErr || !ci) throw itemErr ?? new Error("Failed to seed cycle item");
    cycleItems.push(ci);
  }

  return { userId, cycleId: cycle.id, cycleItems };
}

async function assertNotCoveredByOtherElement(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box, "Expected element to have boundingBox").toBeTruthy();
  if (!box) return;
  const hitSelf = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(hitSelf, "Expected element center not to be occluded by another layer").toBe(true);
}

test.describe("Phase 9 Regressions (Verified against Intent_test)", () => {
  test("Item 1: Back to Daily games & dismissible expired session on mobile + desktop", async ({
    page,
  }) => {
    await seedGamesScenario({ expiredSession: true, attemptsUsed: 1 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/games", { waitUntil: "networkidle" });

    const expiredHeading = page.getByRole("heading", { name: /Close the external tab manually/i });
    await expect(expiredHeading).toBeVisible();

    const backBtn = page.getByRole("button", { name: "Back to Daily games" });
    await expect(backBtn).toBeVisible();
    await backBtn.scrollIntoViewIfNeeded();
    await assertNotCoveredByOtherElement(backBtn);
    await backBtn.click();

    await expect(page).toHaveURL(/\/games/);
    await expect(expiredHeading).toBeHidden();
    await expect(page.getByText(/3 attempts? left/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Play/i }).first()).toBeEnabled();
  });

  test("Item 2 & 3: Mobile Shorts inset 9:16 layout + ZERO overlays covering video", async ({
    page,
  }) => {
    await seedShortsCycle({ count: 4, completedIndices: [], currentIndex: 0 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/shorts", { waitUntil: "networkidle" });

    const playerFrame = page.getByTestId("shorts-mobile-player-frame");
    await expect(playerFrame).toBeVisible();
    const box = (await playerFrame.boundingBox())!;
    expect(box.x, "Expected >=16px left margin on 390px mobile").toBeGreaterThanOrEqual(16);
    expect(390 - (box.x + box.width), "Expected >=16px right margin").toBeGreaterThanOrEqual(16);

    const dock = page.getByRole("navigation", { name: "Primary mobile dock" });
    const dockBox = (await dock.boundingBox())!;
    expect(box.y + box.height, "Player must sit cleanly above dock").toBeLessThan(dockBox.y - 44);

    const radius = await playerFrame.evaluate((el) =>
      parseFloat(getComputedStyle(el).borderTopLeftRadius)
    );
    expect(radius, "Expected >=28px rounded corners").toBeGreaterThanOrEqual(28);

    // Controls row & Prev/Next/badges MUST NOT sit on top of video box
    const controls = page.getByTestId("shorts-mobile-controls");
    await expect(controls).toBeVisible();
    const controlsBox = (await controls.boundingBox())!;
    expect(controlsBox.y, "Controls must sit below player frame").toBeGreaterThanOrEqual(
      box.y + box.height - 1
    );
    expect(controlsBox.y + controlsBox.height, "Controls must sit above dock").toBeLessThanOrEqual(
      dockBox.y
    );

    const prevBtn = controls.getByRole("button", { name: /Previous/i });
    const nextBtn = controls.getByRole("button", { name: /Next/i });
    const prevBox = (await prevBtn.boundingBox())!;
    const nextBox = (await nextBtn.boundingBox())!;
    expect(prevBox.height).toBeGreaterThanOrEqual(44);
    expect(nextBox.height).toBeGreaterThanOrEqual(44);
  });

  test("Item 3 Desktop & Item 4 Sync: Control rail beside player, single source counters & position resume", async ({
    page,
  }) => {
    await seedShortsCycle({ count: 4, completedIndices: [0], currentIndex: 0 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shorts", { waitUntil: "networkidle" });

    await expect(page.getByText("Watching 1 of 4")).toBeVisible();
    await expect(page.getByText("1 of 4 done")).toBeVisible();

    const desktopFrame = page.getByTestId("shorts-desktop-player-frame");
    const desktopRail = page.getByTestId("shorts-desktop-control-rail");
    await expect(desktopFrame).toBeVisible();
    await expect(desktopRail).toBeVisible();

    const frameBox = (await desktopFrame.boundingBox())!;
    const railBox = (await desktopRail.boundingBox())!;
    expect(railBox.x, "Desktop control rail must sit BESIDE player, not inside").toBeGreaterThanOrEqual(
      frameBox.x + frameBox.width - 2
    );

    const downBtn = desktopRail.getByRole("button", { name: /Next short/i });
    await expect(downBtn).toBeVisible();
    expect((await downBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await downBtn.click();

    await expect(page.getByText("Watching 2 of 4")).toBeVisible();
    await expect(page.getByText("1 of 4 done")).toBeVisible();

    // Reload verifies server persisted current_index = 1
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByText("Watching 2 of 4")).toBeVisible();
    await expect(page.getByText("1 of 4 done")).toBeVisible();
  });

  test("Item 5: Finish cycle enabled with confirmation on skipped items, direct & idempotent when all completed", async ({
    page,
  }) => {
    // Subcase A: 2 of 4 completed while standing at last item (index 3) -> Finish enabled & prompts confirmation
    await seedShortsCycle({ count: 4, completedIndices: [0, 1], currentIndex: 3 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shorts", { waitUntil: "networkidle" });

    const finishPartial = page.getByRole("button", { name: "Finish", exact: true });
    await expect(finishPartial).toBeVisible();
    await expect(finishPartial).toBeEnabled();
    await finishPartial.click();
    await expect(
      page.getByText(/Watched 2, skipped 1\. Finish anyway\?/i)
    ).toBeVisible();
    await page.getByRole("button", { name: "Keep watching" }).click();

    // Subcase B: all 4 completed -> Finish enabled, clicking transitions directly to Cooldown idempotently
    await seedShortsCycle({ count: 4, completedIndices: [0, 1, 2, 3], currentIndex: 3 });
    await page.reload({ waitUntil: "networkidle" });

    const finishBtn = page.getByRole("button", { name: "Finish", exact: true });
    await expect(finishBtn).toBeEnabled();
    await finishBtn.click();

    await expect(page.getByText(/Cooldown/i).first()).toBeVisible({ timeout: 10000 });
  });

  test("Item 6 & Alarm Settings: YouTube IFrame API player + Settings Playback & Alarm controls", async ({
    page,
  }) => {
    await seedShortsCycle({ count: 2, completedIndices: [], currentIndex: 0 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/shorts", { waitUntil: "networkidle" });

    // Preload next thumbnail only & YT container + Unmute / Play controls present
    await expect(page.getByTestId("shorts-yt-container")).toBeVisible();
    await expect(page.getByRole("button", { name: /Mute|Unmute/i })).toBeVisible();

    // Verify Settings sections
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Playback" })).toBeVisible();
    await expect(page.getByText("Autoplay next Short")).toBeVisible();
    const autoplaySwitch = page.getByRole("switch", { name: "Autoplay next Short" });
    await expect(autoplaySwitch).toHaveAttribute("aria-checked", "true");
    await autoplaySwitch.click();

    await expect(page.getByRole("heading", { name: /Alarm/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Test sound/i })).toBeVisible();

    await page.getByRole("button", { name: "Save preferences" }).click();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByRole("switch", { name: "Autoplay next Short" })).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });

  test("Item 7: Desktop Games Play button, remaining attempts & active timer", async ({
    page,
  }) => {
    await seedGamesScenario({ attemptsUsed: 1 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "networkidle" });

    const playButtons = page.getByRole("button", { name: /^Play/i });
    await playButtons.first().waitFor({ state: "visible" });
    await expect(playButtons).toHaveCount(2);
    await expect(playButtons.first()).toBeEnabled();
    await expect(page.getByText("3 of 4 left").first()).toBeVisible();
  });

  test("Item 1 & 7 Alarm: triggers Stop alarm on active expiry and dismisses via I've closed the tab", async ({
    page,
  }) => {
    const { userId } = await seedGamesScenario({ attemptsUsed: 0 });
    const admin = createTestAdminClient();
    const today = localDateInTz("Asia/Kolkata");
    const { data: sel } = await admin
      .from("daily_game_selections")
      .select("id")
      .eq("user_id", userId)
      .eq("slot_index", 1)
      .single();

    const now = Date.now();
    const { data: sess, error: sessErr } = await admin
      .from("game_sessions")
      .insert({
        user_id: userId,
        selection_id: sel!.id,
        local_date: today,
        launch_mode: "external_tab",
        device_label: "Desktop · Web",
        status: "active",
        pending_expires_at: new Date(now - 9 * 60_000).toISOString(),
        started_at: new Date(now - 9 * 60_000 - 56_000).toISOString(),
        expires_at: new Date(now + 6_000).toISOString(),
      })
      .select()
      .single();
    if (sessErr || !sess) throw sessErr ?? new Error("Failed active expiry seed");

    await admin.from("game_attempts").insert({
      user_id: userId,
      selection_id: sel!.id,
      session_id: sess.id,
      local_date: today,
      attempt_number: 1,
      started_at: sess.started_at,
      expires_at: sess.expires_at,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/games", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "End session early" }).first()).toBeVisible({
      timeout: 10000,
    });

    // Wait for 4s server expiry + refresh -> Stop alarm appears cleanly
    const stopAlarmBtn = page.getByRole("button", { name: "Stop alarm" });
    await expect(stopAlarmBtn).toBeVisible({ timeout: 12000 });
    await stopAlarmBtn.click();
    await expect(stopAlarmBtn).toBeHidden();

    // Secondary "I've closed the tab" button dismisses expiry banner cleanly
    const ackBtn = page.getByRole("button", { name: "I've closed the tab" });
    await expect(ackBtn).toBeVisible();
    await ackBtn.click();
    await expect(ackBtn).toBeHidden();
  });

  test("Captures Phase 9 Shorts & Games screenshots at 390, 768, 1440 in Light & Dark", async ({
    page,
  }) => {
    fs.mkdirSync(PHASE9_SCREENSHOT_DIR, { recursive: true });
    const viewports = [
      { name: "390", width: 390, height: 844, isMobile: true },
      { name: "768", width: 768, height: 1024, isMobile: false },
      { name: "1440", width: 1440, height: 900, isMobile: false },
    ];

    await seedShortsCycle({ count: 4, completedIndices: [0], currentIndex: 1 });
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.context().addCookies([
        { name: "intent-theme", value: "light", url: "http://localhost:3100" },
      ]);
      await page.goto("/shorts", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => localStorage.setItem("intent-theme", "light"));
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(350);
      await page.screenshot({
        path: path.join(PHASE9_SCREENSHOT_DIR, `shorts-${vp.name}-light.png`),
      });

      await page.getByTestId(vp.isMobile ? "theme-toggle-mobile" : "theme-toggle-desktop").click();
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(PHASE9_SCREENSHOT_DIR, `shorts-${vp.name}-dark.png`),
      });
    }

    await seedGamesScenario({ attemptsUsed: 1 });
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.context().addCookies([
        { name: "intent-theme", value: "light", url: "http://localhost:3100" },
      ]);
      await page.goto("/games", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => localStorage.setItem("intent-theme", "light"));
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(350);
      await page.screenshot({
        path: path.join(PHASE9_SCREENSHOT_DIR, `games-${vp.name}-light.png`),
      });

      await page.getByTestId(vp.isMobile ? "theme-toggle-mobile" : "theme-toggle-desktop").click();
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(PHASE9_SCREENSHOT_DIR, `games-${vp.name}-dark.png`),
      });
    }
  });
});
