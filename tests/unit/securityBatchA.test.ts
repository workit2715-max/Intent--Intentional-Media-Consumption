import { describe, expect, it, vi } from "vitest";
import { toSafeHttpUrl } from "@/lib/security/urls";
import { sanitizeDatabaseErrorMessage } from "@/lib/security/errors";
import nextConfig from "../../next.config";

describe("Batch A Security Helpers & Headers", () => {
  it("accepts only http/https URLs in toSafeHttpUrl", () => {
    expect(toSafeHttpUrl("https://poki.com/en/g/2048")).toBe("https://poki.com/en/g/2048");
    expect(toSafeHttpUrl("http://example.com/game")).toBe("http://example.com/game");
    expect(toSafeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(toSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(toSafeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(toSafeHttpUrl("not a url")).toBeNull();
  });

  it("keeps intentional P0001/P0002 business messages and hides internal Postgres errors", () => {
    expect(
      sanitizeDatabaseErrorMessage({
        code: "P0001",
        message: "Daily game selection window closed at 10:00 AM (Asia/Kolkata)",
      })
    ).toBe("Daily game selection window closed at 10:00 AM (Asia/Kolkata)");

    expect(
      sanitizeDatabaseErrorMessage({
        code: "P0002",
        message: "Cycle not found",
      })
    ).toBe("Cycle not found");

    expect(
      sanitizeDatabaseErrorMessage(
        {
          code: "42P01",
          message: 'relation "private.secret_cache" does not exist',
        },
        "Could not load data."
      )
    ).toBe("Could not load data.");

    expect(
      sanitizeDatabaseErrorMessage({
        code: "23505",
        message: 'duplicate key value violates unique constraint "creators_user_channel_idx"',
      })
    ).toBe("This item already exists.");
  });

  it("removes https: wildcard from frame-src, drops unsafe-eval in production, and sets HSTS without preload", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const rules = await nextConfig.headers!();
      const headers = rules[0]!.headers;
      const byKey = new Map(headers.map((h) => [h.key.toLowerCase(), h.value]));

      const hsts = byKey.get("strict-transport-security") ?? "";
      expect(hsts).toBe("max-age=63072000; includeSubDomains");
      expect(hsts).not.toContain("preload");

      const csp = byKey.get("content-security-policy") ?? "";
      const frameSrc = csp.split(";").find((d) => d.trim().startsWith("frame-src")) ?? "";
      expect(frameSrc).toContain("https://www.youtube.com");
      expect(frameSrc).toContain("https://www.youtube-nocookie.com");
      expect(frameSrc).toContain("https://player.vimeo.com");
      expect(frameSrc).toContain("https://www.dailymotion.com");
      expect(frameSrc).not.toMatch(/\shttps:(;|\s|$)/);

      const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
      expect(scriptSrc).not.toContain("'unsafe-eval'");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
