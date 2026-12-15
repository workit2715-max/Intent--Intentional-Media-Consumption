import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearYoutubeServerCachesForTest,
  CreatorResolutionError,
  fetchRolling24hUploadsForCreators,
  resolveYoutubeCreator,
  type FetchedUploadCandidate,
  type SharedChannelUploadsCacheAdapter,
} from "@/lib/youtube/server";

describe("YouTube Quota & Shared Cache (Phase 15)", () => {
  const origKey = process.env.YOUTUBE_API_KEY;
  const origFetch = global.fetch;

  beforeEach(() => {
    process.env.YOUTUBE_API_KEY = "test-yt-key";
    clearYoutubeServerCachesForTest();
  });

  afterEach(() => {
    process.env.YOUTUBE_API_KEY = origKey;
    global.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it("resolves @handles and /c/ slugs using channels.list (forHandle), NEVER search.list, and uses small avatar", async () => {
    const calledUrls: string[] = [];
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      calledUrls.push(url);
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "UCBJycsmduvYEL83R_U4JriQ",
              snippet: {
                title: "Marques Brownlee",
                customUrl: "@mkbhd",
                thumbnails: {
                  default: { url: "https://yt3.ggpht.com/small-88.jpg" },
                  medium: { url: "https://yt3.ggpht.com/med-240.jpg" },
                  high: { url: "https://yt3.ggpht.com/high-800.jpg" },
                },
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const handleRes = await resolveYoutubeCreator("@mkbhd");
    expect(handleRes.channelId).toBe("UCBJycsmduvYEL83R_U4JriQ");
    expect(handleRes.avatarUrl).toBe("https://yt3.ggpht.com/small-88.jpg");
    expect(calledUrls[0]).toContain("/youtube/v3/channels");
    expect(calledUrls[0]).toContain("forHandle=mkbhd");

    // Repeated lookup hits 10m cache without an extra API call
    await resolveYoutubeCreator("@mkbhd");
    expect(calledUrls.length).toBe(1);

    // Custom /c/ slug uses forHandle (+ forUsername fallback if needed), never search.list
    await resolveYoutubeCreator("https://www.youtube.com/c/SomeCreatorSlug");
    expect(calledUrls.every((u) => !u.includes("/search"))).toBe(true);
  });

  it("shares 10-minute raw upload cache across users without caching per-user state", async () => {
    const channelId = "UC1234567890123456789012";
    const now = Date.now();
    const published2hAgo = new Date(now - 2 * 3600 * 1000).toISOString();
    const published23h58mAgo = new Date(now - (23 * 3600 + 58 * 60) * 1000).toISOString();

    let apiCallCount = 0;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes("playlistItems")) {
        apiCallCount += 1;
        return new Response(
          JSON.stringify({
            items: [
              {
                contentDetails: { videoId: "vid_new_1234", videoPublishedAt: published2hAgo },
                snippet: {
                  title: "Fresh Short",
                  thumbnails: {
                    medium: { url: "https://i.ytimg.com/vi/vid_new_1234/mqdefault.jpg" },
                    high: { url: "https://i.ytimg.com/vi/vid_new_1234/hqdefault.jpg" },
                  },
                },
              },
              {
                contentDetails: { videoId: "vid_edge_123", videoPublishedAt: published23h58mAgo },
                snippet: {
                  title: "Edge Short",
                  thumbnails: {
                    medium: { url: "https://i.ytimg.com/vi/vid_edge_123/mqdefault.jpg" },
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/videos")) {
        apiCallCount += 1;
        return new Response(
          JSON.stringify({
            items: [
              { id: "vid_new_1234", contentDetails: { duration: "PT45S" } },
              { id: "vid_edge_123", contentDetails: { duration: "PT35S" } },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    // Shared DB-style cache adapter representing cross-Lambda shared storage
    const dbCache = new Map<string, FetchedUploadCandidate[]>();
    const sharedCache: SharedChannelUploadsCacheAdapter = {
      getCached: async (ids) => {
        const out = new Map<string, FetchedUploadCandidate[]>();
        for (const id of ids) {
          const val = dbCache.get(id);
          if (val) out.set(id, val);
        }
        return out;
      },
      setCached: async (id, items) => {
        dbCache.set(id, items);
      },
    };

    // User A fetches 24h window ending now
    const userA = await fetchRolling24hUploadsForCreators({
      channelIds: [channelId],
      windowStartIso: new Date(now - 24 * 3600 * 1000).toISOString(),
      sharedCache,
    });
    expect(userA.map((x) => x.youtube_video_id)).toEqual(["vid_new_1234", "vid_edge_123"]);
    expect(userA[0]!.thumbnail_url).toContain("mqdefault.jpg");
    const callsAfterUserA = apiCallCount;
    expect(callsAfterUserA).toBe(2); // 1 playlistItems + 1 videos.list

    // User B on another serverless instance (clear in-memory cache!) within 10m window hits sharedCache:
    // ZERO additional YouTube API calls, and User B's tighter 24h cutoff filters strictly!
    clearYoutubeServerCachesForTest();
    const userB = await fetchRolling24hUploadsForCreators({
      channelIds: [channelId],
      windowStartIso: new Date(now - 23 * 3600 * 1000).toISOString(),
      sharedCache,
    });
    expect(apiCallCount).toBe(callsAfterUserA);
    expect(userB.map((x) => x.youtube_video_id)).toEqual(["vid_new_1234"]);
  });

  it("throws a clear human QUOTA_EXCEEDED error when YouTube daily quota is exhausted", async () => {
    global.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "The request cannot be completed because you have exceeded your quota.",
            errors: [{ reason: "quotaExceeded" }],
          },
        }),
        { status: 403 }
      );
    }) as typeof fetch;

    await expect(resolveYoutubeCreator("@mkbhd")).rejects.toMatchObject({
      name: "CreatorResolutionError",
      code: "QUOTA_EXCEEDED",
      status: 429,
      message: expect.stringMatching(/daily API quota.*midnight Pacific Time/i),
    } satisfies Partial<CreatorResolutionError>);
  });
});
