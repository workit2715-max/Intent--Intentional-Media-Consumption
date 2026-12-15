import { expect, test, type Page } from "@playwright/test";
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

interface AuditControlInfo {
  tag: string;
  role: string | null;
  label: string;
  occurrenceIndex: number;
  ariaPressed: string | null;
  ariaChecked: string | null;
  href: string | null;
  typeAttr: string | null;
  isSubmitSignOut: boolean;
}

async function collectVisibleEnabledControls(page: Page): Promise<AuditControlInfo[]> {
  return page.evaluate(() => {
    const selectors = [
      "button:not([disabled])",
      "a[href]",
      'input:not([disabled]):not([type="hidden"])',
      "select:not([disabled])",
      '[role="switch"]:not([disabled])',
    ].join(", ");

    const seen = new Set<Element>();
    const results: AuditControlInfo[] = [];
    const labelCounts = new Map<string, number>();

    for (const el of document.querySelectorAll(selectors)) {
      if (seen.has(el)) continue;
      seen.add(el);

      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity || "1") === 0
      ) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) continue;

      const label = (
        el.getAttribute("aria-label") ||
        el.textContent?.replace(/\s+/g, " ").trim() ||
        el.getAttribute("placeholder") ||
        el.tagName.toLowerCase()
      ).slice(0, 80);

      const occurrenceIndex = labelCounts.get(label) ?? 0;
      labelCounts.set(label, occurrenceIndex + 1);

      const form = el.closest("form");
      const isSubmitSignOut = form?.getAttribute("action") === "/auth/signout";

      results.push({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role"),
        label,
        occurrenceIndex,
        ariaPressed: el.getAttribute("aria-pressed"),
        ariaChecked: el.getAttribute("aria-checked"),
        href: el.getAttribute("href"),
        typeAttr: el.getAttribute("type"),
        isSubmitSignOut,
      });
    }
    return results;
  });
}

async function verifyControlsNotOccludedAndInteractive(
  page: Page,
  routePath: string,
  vpWidth: number,
  vpHeight: number
) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === "error" || msg.text().toLowerCase().includes("hydration")) {
      consoleErrors.push(msg.text());
    }
  };
  const onPageError = (err: Error) => pageErrors.push(err.message);

  page.on("console", onConsole);
  page.on("pageerror", onPageError);

  try {
    await page.setViewportSize({ width: vpWidth, height: vpHeight });
    await page.goto(routePath, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(450);

    // Audit every visible enabled interactive element via elementFromPoint + effect check
    const initialControls = await collectVisibleEnabledControls(page);
    expect(
      initialControls.length,
      `Expected interactive controls on ${routePath} @ ${vpWidth}px`
    ).toBeGreaterThan(0);

    for (let idx = 0; idx < initialControls.length; idx++) {
      const meta = initialControls[idx]!;

      // Always return to inspected route without slow external networkidle waits
      const currentPath = new URL(page.url()).pathname;
      if (currentPath !== routePath) {
        await page.goto(routePath, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(350);
      }

      // Close any open modal dialog or menu left over from an earlier control click
      const openMenu = page.locator('[role="menu"]:visible').first();
      if ((await openMenu.count()) > 0) {
        await page.keyboard.press("Escape");
        await openMenu.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      }
      const openDialog = page.locator('[role="dialog"]').first();
      if ((await openDialog.count()) > 0) {
        const closeBtn = openDialog.locator(
          'button[aria-label="Close dialog"], button[aria-label="Close sheet"], button:has-text("Done")'
        );
        if ((await closeBtn.count()) > 0) {
          await closeBtn.first().click();
        } else {
          await page.keyboard.press("Escape");
        }
        await openDialog.waitFor({ state: "detached", timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(150);
      }

      const locator = page
        .locator(
          'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), [role="switch"]:not([disabled])'
        )
        .filter({ visible: true });

      const targetIndex = await locator.evaluateAll(
        (els, { expectedLabel, expectedOccurrence }) => {
          let seenCount = 0;
          for (let i = 0; i < els.length; i++) {
            const el = els[i]!;
            const rect = el.getBoundingClientRect();
            if (rect.width < 8 || rect.height < 8) continue;
            const label = (
              el.getAttribute("aria-label") ||
              el.textContent?.replace(/\s+/g, " ").trim() ||
              el.getAttribute("placeholder") ||
              el.tagName.toLowerCase()
            ).slice(0, 80);
            if (label === expectedLabel) {
              if (seenCount === expectedOccurrence) return i;
              seenCount++;
            }
          }
          return -1;
        },
        { expectedLabel: meta.label, expectedOccurrence: meta.occurrenceIndex }
      );

      if (targetIndex < 0) continue;
      const target = locator.nth(targetIndex);
      await target.scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);

      const hitResult = await target.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        const hitDesc = hit
          ? `${hit.tagName.toLowerCase()}.${typeof hit.className === "string" ? hit.className : ""}`
          : "null";
        return {
          notCovered: !!hit && (hit === el || el.contains(hit) || hit.contains(el)),
          hitDesc,
          cx,
          cy,
        };
      });

      expect(
        hitResult.notCovered,
        `Control "${meta.label}" (${meta.tag}) on ${routePath} @ ${vpWidth}px covered by ${hitResult.hitDesc} at (${hitResult.cx}, ${hitResult.cy})`
      ).toBe(true);

      // Skip actually logging out in mid-loop; form action verified instead
      if (meta.isSubmitSignOut) continue;

      if (meta.tag === "select") {
        const options = await target.locator("option").allTextContents();
        expect(options.length).toBeGreaterThan(1);
        continue;
      }

      if (meta.tag === "input" && meta.typeAttr === "range") {
        const beforeVal = await target.inputValue();
        const nextVal = beforeVal === "10" || beforeVal === "80" ? "12" : "10";
        await target.fill(nextVal);
        const afterVal = await target.inputValue();
        expect(afterVal, `Range slider "${meta.label}" did not change value`).not.toBe(beforeVal);
        continue;
      }

      if (meta.tag === "input") {
        await target.fill("https://example.com/test");
        expect(await target.inputValue()).toBe("https://example.com/test");
        await target.fill("");
        continue;
      }

      // Click and observe DOM mutation, dialog, URL change, HTML class change, or network activity
      const beforeUrl = page.url();
      const beforeTheme = await page.locator("html").getAttribute("class");
      const beforePressed = await target.getAttribute("aria-pressed");
      const beforeChecked = await target.getAttribute("aria-checked");
      const beforeLabel = await target.getAttribute("aria-label");
      const beforeDialogs = await page.locator('[role="dialog"]').count();
      const beforeBodyText = await page.locator("body").innerText();

      let rpcOrApiFired = false;
      let popupOpened = false;
      let inFlightApiCount = 0;
      const isTrackedApi = (url: string) =>
        url.includes("/rest/v1/") || url.includes("/api/") || url.includes("rpc/");
      const onReq = (req: { url: () => string }) => {
        if (isTrackedApi(req.url())) {
          rpcOrApiFired = true;
          inFlightApiCount++;
        }
      };
      const onReqDone = (req: { url: () => string }) => {
        if (isTrackedApi(req.url())) {
          inFlightApiCount = Math.max(0, inFlightApiCount - 1);
        }
      };
      const onPopup = async (popup: Page) => {
        popupOpened = true;
        await popup.close().catch(() => {});
      };
      page.on("request", onReq);
      page.on("requestfinished", onReqDone);
      page.on("requestfailed", onReqDone);
      page.on("popup", onPopup);

      // Intercept external window.open if Play button launches external_tab
      await page.evaluate(() => {
        window.open = () => ({ closed: false, close: () => {} }) as unknown as Window;
      });

      await target.click({ timeout: 5000 });
      if (meta.tag === "a" && meta.href && meta.href !== new URL(beforeUrl).pathname) {
        await page.waitForURL((url) => url.pathname === meta.href, { timeout: 3000 }).catch(() => {});
      } else {
        await page.waitForTimeout(250);
        const settleStart = Date.now();
        while (inFlightApiCount > 0 && Date.now() - settleStart < 2500) {
          await page.waitForTimeout(100);
        }
        await page.waitForTimeout(120);
      }
      page.off("request", onReq);
      page.off("requestfinished", onReqDone);
      page.off("requestfailed", onReqDone);
      page.off("popup", onPopup);

      const afterUrl = page.url();
      const afterTheme = await page.locator("html").getAttribute("class");
      const afterPressed = await target.isVisible().then((v) =>
        v ? target.getAttribute("aria-pressed") : null
      );
      const afterChecked = await target.isVisible().then((v) =>
        v ? target.getAttribute("aria-checked") : null
      );
      const afterLabel = await target.isVisible().then((v) =>
        v ? target.getAttribute("aria-label") : null
      );
      const afterDialogs = await page.locator('[role="dialog"]').count();
      const afterBodyText = await page.locator("body").innerText();

      // Also tolerate active anchor on current route (e.g. clicking Settings link while already on /settings)
      const isCurrentNavLink =
        meta.tag === "a" && meta.href !== null && new URL(beforeUrl).pathname === meta.href;

      const observedChange =
        isCurrentNavLink ||
        popupOpened ||
        afterUrl !== beforeUrl ||
        afterTheme !== beforeTheme ||
        afterPressed !== beforePressed ||
        afterChecked !== beforeChecked ||
        afterLabel !== beforeLabel ||
        afterDialogs !== beforeDialogs ||
        afterBodyText !== beforeBodyText ||
        rpcOrApiFired;

      expect(
        observedChange,
        `Dead control detected on ${routePath} @ ${vpWidth}px: "${meta.label}" (${meta.tag}) produced no navigation, state change, dialog, or network call`
      ).toBe(true);

      if (meta.label.toLowerCase().includes("theme") && afterTheme !== beforeTheme) {
        // Restore theme
        await target.click();
      }
    }

    expect(consoleErrors, `Console/Hydration errors on ${routePath} @ ${vpWidth}px`).toEqual([]);
    expect(pageErrors, `Page errors on ${routePath} @ ${vpWidth}px`).toEqual([]);
  } finally {
    page.off("console", onConsole);
    page.off("pageerror", onPageError);
  }
}

test.describe("Item 8: Dead-Control & Occlusion Audit (390px + 1440px)", () => {
  test.setTimeout(120_000);
  for (const vp of [
    { name: "mobile-390", width: 390, height: 844 },
    { name: "desktop-1440", width: 1440, height: 900 },
  ]) {
    test(`audits default routes (/, /videos, /settings) @ ${vp.name}`, async ({ page }) => {
      const { userId } = await ensureSeededE2EUser();
      await resetUserTestState(userId);

      for (const route of ["/", "/videos", "/settings"]) {
        await verifyControlsNotOccludedAndInteractive(page, route, vp.width, vp.height);
      }
    });

    test(`audits /shorts active cycle controls @ ${vp.name}`, async ({ page }) => {
      const { userId } = await ensureSeededE2EUser();
      await resetUserTestState(userId);
      const admin = createTestAdminClient();

      const channelId = "UC_e2e_audit_channel01";
      const { data: creator } = await admin
        .from("creators")
        .insert({
          user_id: userId,
          channel_id: channelId,
          title: "Audit Creator",
          handle: "@audit",
          is_active: true,
        })
        .select()
        .single();

      const { data: content } = await admin
        .from("content_items")
        .insert([
          {
            user_id: userId,
            creator_id: creator!.id,
            youtube_video_id: "dQw4w9WgXcQ",
            channel_id: channelId,
            creator_title: "Audit Creator",
            creator_handle: "@audit",
            title: "Audit Short 1",
            published_at: new Date().toISOString(),
            duration_seconds: 30,
            classification: "verified_short",
          },
          {
            user_id: userId,
            creator_id: creator!.id,
            youtube_video_id: "jNQXAC9IVRw",
            channel_id: channelId,
            creator_title: "Audit Creator",
            creator_handle: "@audit",
            title: "Audit Short 2",
            published_at: new Date(Date.now() - 3600_000).toISOString(),
            duration_seconds: 25,
            classification: "verified_short",
          },
        ])
        .select();

      const { data: cycle } = await admin
        .from("cycles")
        .insert({
          user_id: userId,
          feed_mode: "shorts_only",
          target_count: 2,
          completed_count: 0,
          current_index: 0,
          status: "active",
          window_start_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
        })
        .select()
        .single();

      await admin.from("cycle_items").insert(
        content!.map((c, idx) => ({
          cycle_id: cycle!.id,
          user_id: userId,
          content_item_id: c.id,
          position: idx,
          youtube_video_id: c.youtube_video_id,
          title: c.title,
          creator_title: c.creator_title,
          creator_handle: c.creator_handle,
          duration_seconds: c.duration_seconds,
          classification: c.classification,
        }))
      );

      await verifyControlsNotOccludedAndInteractive(page, "/shorts", vp.width, vp.height);
    });

    test(`audits /games expired state controls @ ${vp.name}`, async ({ page }) => {
      const { userId } = await ensureSeededE2EUser();
      await resetUserTestState(userId);
      const admin = createTestAdminClient();
      const today = localDateInTz("Asia/Kolkata");

      const { data: sel } = await admin
        .from("daily_game_selections")
        .insert({
          user_id: userId,
          local_date: today,
          slot_index: 1,
          provider: "Curated",
          title: "2048",
          url: "https://play2048.co/",
          launch_mode: "external_tab",
        })
        .select()
        .single();

      const now = Date.now();
      const { data: sess } = await admin
        .from("game_sessions")
        .insert({
          user_id: userId,
          selection_id: sel!.id,
          local_date: today,
          launch_mode: "external_tab",
          device_label: "Audit",
          status: "expired",
          pending_expires_at: new Date(now - 600_000).toISOString(),
          started_at: new Date(now - 660_000).toISOString(),
          expires_at: new Date(now - 60_000).toISOString(),
          ended_at: new Date(now - 60_000).toISOString(),
        })
        .select()
        .single();

      await admin.from("game_attempts").insert({
        user_id: userId,
        selection_id: sel!.id,
        session_id: sess!.id,
        local_date: today,
        attempt_number: 1,
        started_at: new Date(now - 660_000).toISOString(),
        expires_at: new Date(now - 60_000).toISOString(),
      });

      await verifyControlsNotOccludedAndInteractive(page, "/games", vp.width, vp.height);
    });
  }

  for (const vp of [
    { name: "mobile-390", width: 390, height: 844 },
    { name: "desktop-1440", width: 1440, height: 900 },
  ]) {
    test(`audits /login initial & fallback controls @ ${vp.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        storageState: { cookies: [], origins: [] },
      });
      const page = await context.newPage();
      await page.route("**/auth/v1/authorize**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<html><body>OAuth Authorize Mock</body></html>",
        });
      });

      try {
        await verifyControlsNotOccludedAndInteractive(page, "/login", vp.width, vp.height);

        // Also open the email fallback and verify its input & submit button are unobstructed
        await page.goto("/login", { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: /Use an email link instead/i }).click();
        await expect(page.getByLabel("Email address")).toBeVisible();
        await page.route("**/auth/v1/otp**", async (route) => {
          await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
        });
        await page.getByLabel("Email address").fill("audit@example.com");
        await page.getByRole("button", { name: /Send magic link/i }).click();
        await expect(page.getByText(/Check your inbox/i)).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }

  for (const vp of [
    { name: "mobile-390", width: 390, height: 844 },
    { name: "desktop-1440", width: 1440, height: 900 },
  ]) {
    test(`audits /videos populated ticket & player sheet/dialog controls @ ${vp.name}`, async ({
      page,
    }) => {
      const { userId } = await ensureSeededE2EUser();
      await resetUserTestState(userId);
      const admin = createTestAdminClient();

      // Pick an IANA zone currently after 08:00 AM so slot stays seeded during audit
      const sealedTz =
        ["Asia/Kolkata", "Europe/London", "America/New_York", "Pacific/Auckland"].find((tz) => {
          const hr =
            Number(
              new Intl.DateTimeFormat("en-US", {
                timeZone: tz,
                hour: "2-digit",
                hour12: false,
              }).format(new Date())
            ) % 24;
          return hr >= 8;
        }) ?? "Asia/Kolkata";

      const localDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: sealedTz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());

      await admin.from("profiles").update({ timezone: sealedTz }).eq("id", userId);
      await admin.from("daily_video_selections").insert({
        user_id: userId,
        local_date: localDate,
        slot_index: 1,
        provider: "YouTube",
        title: "YouTube Developers API Demo",
        url: "https://www.youtube.com/watch?v=M7lc1UVf-VE",
        embed_url:
          "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1&rel=0&enablejsapi=1",
        duration_seconds: 1300,
        is_embeddable: true,
      });

      await verifyControlsNotOccludedAndInteractive(page, "/videos", vp.width, vp.height);

      // Now explicitly open the mobile player sheet / desktop theater dialog and audit every control inside it
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/videos", { waitUntil: "domcontentloaded" });
      if (vp.width < 768) {
        await page.getByRole("button", { name: /Play Ticket 1/i }).click();
      } else {
        await page.getByRole("button", { name: "Open player" }).click();
      }

      const dialog = page.locator('[role="dialog"]');
      await expect(dialog).toBeVisible();

      const innerControls = dialog.locator("button:not([disabled]), a[href]");
      const count = await innerControls.count();
      expect(count).toBeGreaterThanOrEqual(3);

      for (let i = 0; i < count; i++) {
        const ctrl = innerControls.nth(i);
        if (!(await ctrl.isVisible())) continue;
        const label = ((await ctrl.getAttribute("aria-label")) || (await ctrl.innerText())).trim();
        const notCovered = await ctrl.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
        });
        expect(notCovered, `Dialog control "${label}" was covered @ ${vp.name}`).toBe(true);
      }

      if (vp.width < 768) {
        const custom = dialog.getByTestId("mobile-video-custom-controls");
        await expect(custom).toBeVisible();
        await custom.getByRole("button", { name: /Mute video|Unmute video/i }).click();
        await custom.getByRole("button", { name: "Forward 10 seconds" }).click();
        await custom.getByRole("button", { name: "Back 10 seconds" }).click();
        await custom.getByRole("button", { name: /Playback speed/i }).click();
        await expect(custom.getByRole("menu", { name: "Playback speed options" })).toBeVisible();
        await custom.getByRole("menuitemradio").first().click();
      }

      // Close control inside sheet/dialog dismisses dialog and destroys player
      await dialog.getByRole("button", { name: /^Close$/i }).click();
      await expect(dialog).toBeHidden();
    });
  }
});
