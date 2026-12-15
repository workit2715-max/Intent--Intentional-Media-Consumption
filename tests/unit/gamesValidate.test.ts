import { describe, expect, it, vi } from "vitest";
import { UnsafeUrlError } from "@/lib/security/ssrf";
import { validateDailyGameUrl } from "@/lib/games/validate";

describe("Daily Games URL & SSRF Validation", () => {
  it("accepts NYT Games and Poki HTTPS links with clean external_tab launch mode", async () => {
    const poki = await validateDailyGameUrl("https://poki.com/en/g/2048");
    expect(poki.provider).toBe("Poki");
    expect(poki.title).toBe("2048");
    expect(poki.launchMode).toBe("external_tab");

    const nyt = await validateDailyGameUrl("https://www.nytimes.com/games/connections");
    expect(nyt.provider).toBe("NYT Games");
    expect(nyt.title).toBe("Connections");
    expect(nyt.launchMode).toBe("external_tab");
  });

  it("falls back unlisted HTTPS game providers to external_tab instead of unallowlisted iframe", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 200 })
    );
    try {
      const unlisted = await validateDailyGameUrl("https://example.com/mini-game");
      expect(unlisted.provider).toBe("example.com");
      expect(unlisted.launchMode).toBe("external_tab");
      expect(unlisted.embedUrl).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("blocks SSRF private/loopback/file schemes in Daily Game inputs", async () => {
    await expect(validateDailyGameUrl("http://127.0.0.1:8080/game")).rejects.toThrow(
      UnsafeUrlError
    );
    await expect(validateDailyGameUrl("http://169.254.169.254/latest")).rejects.toThrow(
      UnsafeUrlError
    );
    await expect(validateDailyGameUrl("file:///C:/Windows/win.ini")).rejects.toThrow(
      UnsafeUrlError
    );
  });
});
