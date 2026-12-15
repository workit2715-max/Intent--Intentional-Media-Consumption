import { expect, test } from "@playwright/test";
import { ensureSeededE2EUser, resetUserTestState } from "./helpers/testEnv";

test.describe("Performance Budgets (Mobile 390px)", () => {
  test("meets LCP < 2.0s, CLS < 0.05, and no long tasks > 100ms during transitions", async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(90_000);
    test.skip(!isMobile, "Runs under 390px mobile-chrome project");

    const { userId } = await ensureSeededE2EUser();
    await resetUserTestState(userId);

    await page.setViewportSize({ width: 390, height: 844 });

    // Warm server + Supabase connection pool once before measuring routes
    await page.goto("/", { waitUntil: "load" });
    await page.waitForTimeout(400);

    const routes = ["/", "/shorts", "/videos", "/games", "/settings"] as const;
    const report: Array<{ route: string; lcpMs: number; cls: number }> = [];

    for (const route of routes) {
      await page.addInitScript(() => {
        (window as unknown as { __perf: { lcp: number; cls: number; longTasks: number[] } }).__perf = {
          lcp: 0,
          cls: 0,
          longTasks: [],
        };
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              (window as unknown as { __perf: { lcp: number } }).__perf.lcp = entry.startTime;
            }
          }).observe({ type: "largest-contentful-paint", buffered: true });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
              if (!entry.hadRecentInput) {
                (window as unknown as { __perf: { cls: number } }).__perf.cls += entry.value ?? 0;
              }
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {
          // Ignore unsupported observers
        }
      });

      await page.goto(route, { waitUntil: "load" });
      await page.waitForTimeout(600);

      const metrics = await page.evaluate(
        () => (window as unknown as { __perf: { lcp: number; cls: number } }).__perf
      );
      report.push({
        route,
        lcpMs: Math.round(metrics.lcp),
        cls: Number(metrics.cls.toFixed(4)),
      });

      expect(metrics.cls, `CLS >= 0.05 on ${route} (${metrics.cls})`).toBeLessThan(0.05);
      expect(metrics.lcp, `LCP >= 2000ms on ${route} (${metrics.lcp}ms)`).toBeLessThan(2000);
    }

    // Measure long tasks (> 100ms) and interaction latency during route transitions + theme toggle
    await page.evaluate(() => {
      (window as unknown as { __transLongTasks: number[] }).__transLongTasks = [];
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.duration > 100) {
              (window as unknown as { __transLongTasks: number[] }).__transLongTasks.push(
                Math.round(entry.duration)
              );
            }
          }
        }).observe({ type: "longtask", buffered: false });
      } catch {
        // Ignore if longtask unsupported
      }
    });

    const t0 = await page.evaluate(() => performance.now());
    await page.getByRole("button", { name: "Toggle color theme" }).tap();
    const clickLatencyMs = await page.evaluate((start) => performance.now() - start, t0);
    expect(clickLatencyMs, `Theme toggle latency (${clickLatencyMs}ms) >= 150ms`).toBeLessThan(150);

    const dockNav = page.getByRole("navigation", { name: "Primary mobile dock" });
    await dockNav.getByRole("link", { name: "Shorts" }).tap();
    await expect(page).toHaveURL(/\/shorts$/);
    await page.waitForTimeout(300);

    const longTasks = await page.evaluate(
      () => (window as unknown as { __transLongTasks: number[] }).__transLongTasks ?? []
    );
    expect(longTasks, `Long tasks > 100ms during transitions: ${longTasks.join(",")}`).toEqual([]);

    console.log("PERF_BUDGET_REPORT:", JSON.stringify(report));
  });
});
