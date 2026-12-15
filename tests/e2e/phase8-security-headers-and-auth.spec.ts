import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Phase 8 Security, API Auth Gates & Client Bundle Audit", () => {
  test("never leaks YOUTUBE_API_KEY or service_role secret into compiled static client chunks", () => {
    const testStatic = path.resolve(process.cwd(), ".next-test/static");
    const defaultStatic = path.resolve(process.cwd(), ".next/static");
    const staticDir = fs.existsSync(testStatic) ? testStatic : defaultStatic;
    expect(fs.existsSync(staticDir)).toBe(true);

    const ytKey = process.env.YOUTUBE_API_KEY?.trim();
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (entry.name.endsWith(".js")) files.push(full);
      }
      return files;
    };

    const chunks = walk(staticDir);
    expect(chunks.length).toBeGreaterThan(0);

    for (const chunk of chunks) {
      const src = fs.readFileSync(chunk, "utf8");
      if (ytKey && ytKey.length > 8) {
        expect(src, `Found YOUTUBE_API_KEY in ${chunk}`).not.toContain(ytKey);
      }
      expect(src).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });

  test("enforces CSP and security headers on page responses", async ({ request }) => {
    const res = await request.get("/login");
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
    const csp = headers["content-security-policy"] ?? "";
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    const frameSrc = csp.split(";").find((d) => d.trim().startsWith("frame-src")) ?? "";
    expect(frameSrc).toContain("https://www.youtube.com");
    expect(frameSrc).toContain("https://www.youtube-nocookie.com");
    expect(frameSrc).toContain("https://player.vimeo.com");
    expect(frameSrc).toContain("https://www.dailymotion.com");
    expect(frameSrc).not.toMatch(/\shttps:(;|\s|$)/);
  });

  test("rejects unauthenticated calls to all mutating API routes with 401", async ({ request }) => {
    for (const [endpoint, payload] of [
      ["/api/creators/resolve", { input: "@mkbhd" }],
      ["/api/shorts/generate", {}],
      ["/api/videos/validate", { slotIndex: 1, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }],
      ["/api/games/validate", { slotIndex: 1, url: "https://poki.com/en/g/2048" }],
    ] as const) {
      const res = await request.post(endpoint, { data: payload });
      expect(res.status(), `Expected 401 on ${endpoint}`).toBe(401);
    }
  });
});
