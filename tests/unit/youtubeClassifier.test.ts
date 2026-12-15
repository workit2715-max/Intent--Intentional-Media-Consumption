import { describe, expect, it } from "vitest";
import {
  channelIdToUploadsPlaylistId,
  classifyYoutubeVideo,
  CreatorResolutionError,
  parseIsoDurationSeconds,
  parseYoutubeCreatorInput,
  YOUTUBE_SHORTS_MAX_DURATION_SECONDS,
} from "@/lib/youtube/server";

describe("YouTube Creator Input Sanitization & Classification", () => {
  it("parses valid channel IDs, @handles, and official youtube.com URLs", () => {
    expect(parseYoutubeCreatorInput("UCBJycsmduvYEL83R_U4JriQ")).toEqual({
      kind: "channel_id",
      value: "UCBJycsmduvYEL83R_U4JriQ",
    });
    expect(parseYoutubeCreatorInput("@mkbhd")).toEqual({
      kind: "handle",
      value: "mkbhd",
    });
    expect(parseYoutubeCreatorInput("https://www.youtube.com/@mkbhd/shorts")).toEqual({
      kind: "handle",
      value: "mkbhd",
    });
    expect(
      parseYoutubeCreatorInput("https://youtube.com/channel/UCXuqSBlHAE6Xw-yeJA0Tunw")
    ).toEqual({
      kind: "channel_id",
      value: "UCXuqSBlHAE6Xw-yeJA0Tunw",
    });
  });

  it("rejects non-YouTube hosts, file/javascript schemes, and credential URLs", () => {
    for (const bad of [
      "http://localhost:3000/@mkbhd",
      "https://evil.example.com/@mkbhd",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://user:pass@youtube.com/@mkbhd",
      "https://youtu.be/dQw4w9WgXcQ",
    ]) {
      expect(() => parseYoutubeCreatorInput(bad)).toThrow(CreatorResolutionError);
    }
  });

  it("converts UC channel ID to UU uploads playlist ID cleanly", () => {
    expect(channelIdToUploadsPlaylistId("UCBJycsmduvYEL83R_U4JriQ")).toBe(
      "UUBJycsmduvYEL83R_U4JriQ"
    );
  });

  it("parses ISO-8601 durations and avoids mislabeling likely/unknown Shorts as verified", () => {
    expect(parseIsoDurationSeconds("PT58S")).toBe(58);
    expect(parseIsoDurationSeconds("PT2M59S")).toBe(179);
    expect(parseIsoDurationSeconds("PT3M01S")).toBe(181);
    expect(YOUTUBE_SHORTS_MAX_DURATION_SECONDS).toBe(180);

    expect(
      classifyYoutubeVideo({ durationSeconds: 58, shortsProbeResult: "is_short" })
    ).toBe("verified_short");

    // Inconclusive probe never fabricates verified_short
    expect(
      classifyYoutubeVideo({ durationSeconds: 58, shortsProbeResult: "inconclusive" })
    ).toBe("likely_short");

    // Redirected /shorts -> /watch classifies cleanly as long_video
    expect(
      classifyYoutubeVideo({ durationSeconds: 90, shortsProbeResult: "redirected_watch" })
    ).toBe("long_video");

    expect(classifyYoutubeVideo({ durationSeconds: 240 })).toBe("long_video");
    expect(classifyYoutubeVideo({ durationSeconds: null })).toBe("unknown");
  });
});
