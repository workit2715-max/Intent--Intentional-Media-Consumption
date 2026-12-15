import { expect, test } from "@playwright/test";
import {
  createTestAdminClient,
  ensureSeededE2EUser,
  getTestSupabaseConfig,
  resetUserTestState,
  STORAGE_STATE_PATH,
} from "./helpers/testEnv";

test.describe("Phase 15: Free-Tier Guarantees (Direct RPC Progress, No Progress Broadcast, Retention, Unoptimized Explicit Images)", () => {
  test("Shorts progress saves directly to Supabase RPC with zero Vercel /api calls, zero progress Realtime reloads on Device B, and explicit img dimensions", async ({
    browser,
  }) => {
    const { userId } = await ensureSeededE2EUser();
    await resetUserTestState(userId);
    const admin = createTestAdminClient();

    // Seed active creator + active cycle with 2 Shorts
    const { data: creator, error: cErr } = await admin
      .from("creators")
      .insert({
        user_id: userId,
        channel_id: "UC1234567890123456789012",
        handle: "@freetiertest",
        title: "Free Tier Creator",
        avatar_url: "https://yt3.ggpht.com/small-88.jpg",
        is_active: true,
      })
      .select()
      .single();
    if (cErr || !creator) throw cErr;

    const now = Date.now();
    const { data: contentRows, error: ciErr } = await admin
      .from("content_items")
      .insert([
        {
          user_id: userId,
          creator_id: creator.id,
          youtube_video_id: "M7lc1UVf-VE",
          channel_id: creator.channel_id,
          creator_title: creator.title,
          title: "Free Tier Short 1",
          duration_seconds: 60,
          classification: "verified_short",
          published_at: new Date(now - 3600_000).toISOString(),
        },
        {
          user_id: userId,
          creator_id: creator.id,
          youtube_video_id: "aqz-KE-bpKQ",
          channel_id: creator.channel_id,
          creator_title: creator.title,
          title: "Free Tier Short 2",
          duration_seconds: 60,
          classification: "verified_short",
          published_at: new Date(now - 1800_000).toISOString(),
        },
      ])
      .select();
    if (ciErr || !contentRows || contentRows.length < 2) throw ciErr;

    const { data: cycle, error: cycErr } = await admin
      .from("cycles")
      .insert({
        user_id: userId,
        feed_mode: "shorts_only",
        target_count: 2,
        status: "active",
        window_start_at: new Date(now - 24 * 3600_000).toISOString(),
      })
      .select()
      .single();
    if (cycErr || !cycle) throw cycErr;

    const { data: cycleItems, error: ciItemErr } = await admin
      .from("cycle_items")
      .insert([
        {
          cycle_id: cycle.id,
          user_id: userId,
          content_item_id: contentRows[0]!.id,
          position: 0,
          youtube_video_id: contentRows[0]!.youtube_video_id,
          title: contentRows[0]!.title,
          creator_title: creator.title,
          duration_seconds: 60,
          classification: "verified_short",
          status: "pending",
        },
        {
          cycle_id: cycle.id,
          user_id: userId,
          content_item_id: contentRows[1]!.id,
          position: 1,
          youtube_video_id: contentRows[1]!.youtube_video_id,
          title: contentRows[1]!.title,
          creator_title: creator.title,
          duration_seconds: 60,
          classification: "verified_short",
          status: "pending",
        },
      ])
      .select();
    if (ciItemErr || !cycleItems || cycleItems.length < 2) throw ciItemErr;
    const firstItem = cycleItems.find((ci) => ci.position === 0)!;

    const ctxA = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 1440, height: 900 },
    });
    const ctxB = await browser.newContext({
      storageState: STORAGE_STATE_PATH,
      viewport: { width: 1440, height: 900 },
    });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      const initialResyncPromise = pageB
        .waitForResponse(
          (res) =>
            res.url().includes("/rest/v1/rpc/get_intent_state") &&
            res.status() === 200,
          { timeout: 10000 }
        )
        .catch(() => null);
      await Promise.all([
        pageA.goto("/shorts", { waitUntil: "domcontentloaded" }),
        pageB.goto("/shorts", { waitUntil: "domcontentloaded" }),
      ]);
      await expect(pageB.getByText(/Watching 1 of 2/i)).toBeVisible();
      await initialResyncPromise;

      // Verify zero Vercel /_next/image optimization calls & explicit img width/height on creator avatars
      const imgAudit = await pageA.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll("img"));
        return imgs.map((img) => ({
          src: img.getAttribute("src") ?? "",
          w: img.getAttribute("width"),
          h: img.getAttribute("height"),
        }));
      });
      for (const img of imgAudit) {
        expect(img.src).not.toContain("/_next/image");
        expect(Number(img.w)).toBeGreaterThan(0);
        expect(Number(img.h)).toBeGreaterThan(0);
      }

      // Track Vercel /api/ calls + Supabase get_intent_state calls on Device B after initial settle
      await pageB.waitForTimeout(300);
      const vercelApiHitsOnA: string[] = [];
      const deviceBRefreshesDuringProgress: string[] = [];
      const deviceBVercelTimeHits: string[] = [];

      const appOrigin = new URL(pageA.url()).origin;
      pageA.on("request", (req) => {
        const u = new URL(req.url());
        if (
          u.origin === appOrigin &&
          (u.pathname.startsWith("/api/") || u.pathname.startsWith("/_next/image"))
        ) {
          vercelApiHitsOnA.push(u.pathname);
        }
      });
      pageB.on("request", (req) => {
        const u = new URL(req.url());
        if (u.origin === appOrigin && u.pathname === "/api/time") {
          deviceBVercelTimeHits.push(u.pathname);
        }
        if (u.pathname.includes("/rest/v1/rpc/get_intent_state")) {
          deviceBRefreshesDuringProgress.push(u.pathname);
        }
      });

      // Perform a non-completing progress tick directly on cycle_items via DB update AND via real report_short_progress RPC
      await admin
        .from("cycle_items")
        .update({ covered_seconds: 6, watch_percent: 10 })
        .eq("cycle_id", cycle.id)
        .eq("position", 0);

      const cfg = getTestSupabaseConfig();
      const tickRes = await pageA.evaluate(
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
              p_new_ranges: [[0, 2]],
              p_duration_seconds: 60,
              p_playback_ended: false,
            }),
          });
          return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
        },
        {
          itemId: firstItem.id,
          supabaseUrl: cfg.supabaseUrl,
          publishableKey: cfg.publishableKey,
        }
      );
      expect(tickRes.ok, JSON.stringify(tickRes)).toBe(true);
      expect(tickRes.body?.is_completed).toBe(false);

      await pageB.waitForTimeout(1200);
      expect(deviceBRefreshesDuringProgress).toEqual([]);
      expect(deviceBVercelTimeHits).toEqual([]);
      expect(vercelApiHitsOnA).toEqual([]);

      // Verify cycle-level skip/position change on Device A STILL broadcasts immediately to Device B via `cycles`!
      await pageA.getByRole("button", { name: /Next Short/i }).click();
      await expect(pageB.getByText(/Watching 2 of 2/i)).toBeVisible({ timeout: 8000 });
      await expect(pageB.getByText(/1 of 2 done/i)).toBeVisible({ timeout: 8000 });

      // Even cycle-level Realtime refresh should NOT re-hit /api/time on Vercel
      expect(deviceBVercelTimeHits).toEqual([]);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
