import { EventEmitter } from "node:events";
import type http from "node:http";
import type https from "node:https";
import { describe, expect, it } from "vitest";
import {
  isForbiddenIpAddress,
  safeFetchWithSsrfGuard,
  UnsafeUrlError,
  validateSafeExternalUrl,
  type PinnedRequestImpl,
} from "@/lib/security/ssrf";
import {
  extractDailymotionVideoId,
  extractVimeoVideoId,
  extractYoutubeVideoId,
  validateDailyVideoUrl,
} from "@/lib/videos/validate";

describe("SSRF Protection Guard", () => {
  it("blocks private, loopback, link-local metadata, and IPv6 addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isForbiddenIpAddress(ip), `Expected forbidden: ${ip}`).toBe(true);
    }

    expect(isForbiddenIpAddress("8.8.8.8")).toBe(false);
    expect(isForbiddenIpAddress("142.250.190.46")).toBe(false);
  });

  it("rejects file://, credentials, localhost, and private DNS resolution", async () => {
    await expect(validateSafeExternalUrl("file:///etc/passwd")).rejects.toThrow(UnsafeUrlError);
    await expect(validateSafeExternalUrl("http://localhost:3000/test")).rejects.toThrow(
      UnsafeUrlError
    );
    await expect(
      validateSafeExternalUrl("https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ")
    ).rejects.toThrow(UnsafeUrlError);
    await expect(
      validateSafeExternalUrl("https://rebind.example.com/video", async () => [
        { address: "10.0.0.42" },
      ])
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("blocks extra reserved IPv4 and IPv6 ranges (TEST-NETs, 6to4, Teredo, hex v4-mapped, NAT64, discard, doc)", () => {
    for (const ip of [
      "192.0.0.1",
      "192.0.2.1",
      "192.88.99.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "::",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:a9fe:a9fe",
      "::127.0.0.1",
      "100::1",
      "2001::1",
      "2001:2::1",
      "2001:db8::1",
      "2002:7f00:1::1",
      "64:ff9b::10.0.0.1",
      "64:ff9b:1::1",
      "fec0::1",
      "ff02::1",
    ]) {
      expect(isForbiddenIpAddress(ip), `Expected forbidden: ${ip}`).toBe(true);
    }

    expect(isForbiddenIpAddress("2606:4700:4700::1111")).toBe(false);
    expect(isForbiddenIpAddress("2001:4860:4860::8888")).toBe(false);
  });

  it("allows only ports 80 (http) and 443 (https)", async () => {
    const pubLookup = async () => [{ address: "93.184.216.34" }];
    await expect(validateSafeExternalUrl("http://example.com:80/path", pubLookup)).resolves.toBeInstanceOf(URL);
    await expect(validateSafeExternalUrl("https://example.com:443/path", pubLookup)).resolves.toBeInstanceOf(URL);

    for (const badPortUrl of [
      "http://example.com:8080/",
      "https://example.com:8443/",
      "http://example.com:3000/",
      "http://example.com:22/",
      "http://example.com:443/",
      "https://example.com:80/",
    ]) {
      await expect(
        validateSafeExternalUrl(badPortUrl, pubLookup),
        `Expected unsafe port rejected: ${badPortUrl}`
      ).rejects.toMatchObject({ code: "UNSAFE_PORT" });
    }
  });

  it("pins outbound node requests to the exact resolved public IP (preventing DNS rebinding)", async () => {
    let dnsCalls = 0;
    const seenRequests: Array<{
      hostname?: string | null;
      servername?: string;
      hostHeader?: string;
      lookupAll: Array<{ address: string; family: number }>;
      lookupSingle: { address: string; family: number };
    }> = [];

    const mockReqImpl: PinnedRequestImpl = ((
      options: https.RequestOptions,
      cb?: (res: http.IncomingMessage) => void
    ) => {
      const lookupAll: Array<{ address: string; family: number }> = [];
      let lookupSingle = { address: "", family: 0 };

      if (typeof options.lookup === "function") {
        const lookup = options.lookup as (
          hostname: string,
          opts: { all?: boolean },
          cb: (...args: unknown[]) => void
        ) => void;
        lookup(options.hostname ?? "", { all: true }, (_e, addrs) => {
          lookupAll.push(...(addrs as Array<{ address: string; family: number }>));
        });
        lookup(options.hostname ?? "", {}, (_e, address, family) => {
          lookupSingle = { address: address as string, family: family as number };
        });
      }

      seenRequests.push({
        hostname: options.hostname,
        servername: options.servername,
        hostHeader: (options.headers as Record<string, string> | undefined)?.Host,
        lookupAll,
        lookupSingle,
      });

      const reqEmitter = new EventEmitter() as http.ClientRequest;
      reqEmitter.setTimeout = () => reqEmitter;
      reqEmitter.destroy = () => reqEmitter;
      reqEmitter.end = () => {
        const resEmitter = new EventEmitter() as http.IncomingMessage;
        resEmitter.statusCode = seenRequests.length === 1 ? 302 : 200;
        resEmitter.headers =
          seenRequests.length === 1
            ? { location: "https://cdn.example.org/video" }
            : { "content-type": "text/html" };
        resEmitter.resume = () => resEmitter;
        resEmitter.destroy = () => resEmitter;
        cb?.(resEmitter);
        resEmitter.emit("data", Buffer.from("ok"));
        resEmitter.emit("end");
        return reqEmitter;
      };
      return reqEmitter;
    }) as PinnedRequestImpl;

    const result = await safeFetchWithSsrfGuard("https://public.example.com/start", {
      lookupFn: async (host) => {
        dnsCalls += 1;
        if (host === "cdn.example.org") return [{ address: "198.41.0.4" }];
        // Even if called a 2nd time with same host (rebinding attempt), our request socket still uses the 1st resolved IP
        return dnsCalls === 1 ? [{ address: "93.184.216.34" }] : [{ address: "127.0.0.1" }];
      },
      requestImpl: mockReqImpl,
    });

    expect(result.finalUrl).toBe("https://cdn.example.org/video");
    expect(result.status).toBe(200);
    expect(dnsCalls).toBe(2); // Once per hop only
    expect(seenRequests[0]?.servername).toBe("public.example.com");
    expect(seenRequests[0]?.hostHeader).toBe("public.example.com");
    expect(seenRequests[0]?.lookupAll).toEqual([{ address: "93.184.216.34", family: 4 }]);
    expect(seenRequests[0]?.lookupSingle).toEqual({ address: "93.184.216.34", family: 4 });
    expect(seenRequests[1]?.lookupAll).toEqual([{ address: "198.41.0.4", family: 4 }]);
  });

  it("blocks redirects targeting internal metadata or private IPs", async () => {
    await expect(
      safeFetchWithSsrfGuard("https://public.example.com/start", {
        lookupFn: async (host) => {
          if (host === "public.example.com") return [{ address: "93.184.216.34" }];
          return [{ address: "169.254.169.254" }];
        },
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/meta-data/" },
          }),
      })
    ).rejects.toThrow(UnsafeUrlError);
  });
});

describe("Daily Video Provider Parsers & Non-Embeddable Rejections", () => {
  it("extracts canonical IDs for YouTube, Vimeo, and Dailymotion", () => {
    expect(
      extractYoutubeVideoId(new URL("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
    ).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId(new URL("https://youtu.be/dQw4w9WgXcQ"))).toBe(
      "dQw4w9WgXcQ"
    );
    expect(extractVimeoVideoId(new URL("https://vimeo.com/76979871"))).toBe("76979871");
    expect(extractDailymotionVideoId(new URL("https://dai.ly/x8abcde"))).toBe("x8abcde");
  });

  it("returns honest non-embeddable explanation for DRM/blocked hosts without bypassing", async () => {
    const res = await validateDailyVideoUrl("https://www.netflix.com/watch/80057281");
    expect(res.isEmbeddable).toBe(false);
    expect(res.unsupportedReason).toMatch(/Netflix/i);
  });
});
