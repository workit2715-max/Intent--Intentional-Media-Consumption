import { safeFetchWithSsrfGuard, UnsafeUrlError, validateSafeExternalUrl } from "@/lib/security/ssrf";
import {
  buildYoutubeNoCookieEmbedUrl,
  buildYoutubeWatchUrl,
  extractDailymotionVideoId,
  extractVimeoVideoId,
  extractYoutubeVideoId,
} from "@/lib/videos/parsers";

export { extractDailymotionVideoId, extractVimeoVideoId, extractYoutubeVideoId };

export interface ValidatedVideoResult {
  url: string;
  embedUrl: string | null;
  provider: string;
  title: string;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  isEmbeddable: boolean;
  unsupportedReason: string | null;
}

const KNOWN_NON_EMBEDDABLE_HOSTS = new Map<string, string>([
  ["netflix.com", "Netflix does not allow embedded playback inside third-party apps."],
  ["www.netflix.com", "Netflix does not allow embedded playback inside third-party apps."],
  ["primevideo.com", "Prime Video blocks embedded playback outside its official player."],
  ["www.primevideo.com", "Prime Video blocks embedded playback outside its official player."],
  ["disneyplus.com", "Disney+ blocks embedded playback outside its official player."],
  ["www.disneyplus.com", "Disney+ blocks embedded playback outside its official player."],
  ["hulu.com", "Hulu blocks embedded playback outside its official player."],
  ["www.hulu.com", "Hulu blocks embedded playback outside its official player."],
]);

export async function validateDailyVideoUrl(rawUrl: string): Promise<ValidatedVideoResult> {
  const parsed = await validateSafeExternalUrl(rawUrl);
  const host = parsed.hostname.toLowerCase();

  const knownBlocked = KNOWN_NON_EMBEDDABLE_HOSTS.get(host);
  if (knownBlocked) {
    return {
      url: parsed.toString(),
      embedUrl: null,
      provider: host.replace(/^www\./, ""),
      title: "Unsupported provider",
      thumbnailUrl: null,
      durationSeconds: null,
      isEmbeddable: false,
      unsupportedReason: knownBlocked,
    };
  }

  // 1. YouTube
  const ytId = extractYoutubeVideoId(parsed);
  if (ytId) {
    const canonical = buildYoutubeWatchUrl(ytId);
    let title = "YouTube Video";
    let thumbnailUrl: string | null = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    let isEmbeddable = true;
    let unsupportedReason: string | null = null;

    // Optional server API check for explicit creator embeddable=false restriction
    const apiKey = process.env.YOUTUBE_API_KEY?.trim();
    if (apiKey) {
      try {
        const apiRes = await fetch(
          `https://www.googleapis.com/youtube/v3/videos?part=snippet,status&id=${encodeURIComponent(
            ytId
          )}&key=${encodeURIComponent(apiKey)}`,
          { cache: "no-store" }
        );
        if (apiRes.ok) {
          const data = (await apiRes.json()) as {
            items?: Array<{
              snippet?: {
                title?: string;
                thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
              };
              status?: { embeddable?: boolean; privacyStatus?: string };
            }>;
          };
          const item = data.items?.[0];
          if (!item) {
            return {
              url: canonical,
              embedUrl: null,
              provider: "YouTube",
              title: "Video not found",
              thumbnailUrl: null,
              durationSeconds: null,
              isEmbeddable: false,
              unsupportedReason: "That YouTube video was not found or is private.",
            };
          }
          if (item.snippet?.title) title = item.snippet.title.trim();
          thumbnailUrl =
            item.snippet?.thumbnails?.high?.url ??
            item.snippet?.thumbnails?.medium?.url ??
            thumbnailUrl;
          if (item.status?.embeddable === false) {
            isEmbeddable = false;
            unsupportedReason =
              "The creator disabled embedded playback for this YouTube video.";
          }
        }
      } catch {
        // Fall through to oEmbed check
      }
    }

    if (isEmbeddable && title === "YouTube Video") {
      try {
        const oembed = await safeFetchWithSsrfGuard(
          `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonical)}`
        );
        if (oembed.status === 200 && oembed.bodyText) {
          const parsedMeta = JSON.parse(oembed.bodyText) as {
            title?: string;
            thumbnail_url?: string;
          };
          if (parsedMeta.title) title = parsedMeta.title.trim();
          if (parsedMeta.thumbnail_url) thumbnailUrl = parsedMeta.thumbnail_url;
        } else if (oembed.status === 401 || oembed.status === 403 || oembed.status === 404) {
          isEmbeddable = false;
          unsupportedReason = "YouTube oEmbed reports embedding is disabled or unavailable.";
        }
      } catch {
        // Metadata fallback preserved
      }
    }

    return {
      url: canonical,
      embedUrl: isEmbeddable ? buildYoutubeNoCookieEmbedUrl(ytId) : null,
      provider: "YouTube",
      title,
      thumbnailUrl,
      durationSeconds: null,
      isEmbeddable,
      unsupportedReason,
    };
  }

  // 2. Vimeo
  const vimeoId = extractVimeoVideoId(parsed);
  if (vimeoId) {
    const canonical = `https://vimeo.com/${vimeoId}`;
    try {
      const oembed = await safeFetchWithSsrfGuard(
        `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(canonical)}`
      );
      if (oembed.status === 403) {
        return {
          url: canonical,
          embedUrl: null,
          provider: "Vimeo",
          title: "Restricted Vimeo video",
          thumbnailUrl: null,
          durationSeconds: null,
          isEmbeddable: false,
          unsupportedReason: "Vimeo creator restricted embedding outside vimeo.com.",
        };
      }
      if (oembed.status === 200 && oembed.bodyText) {
        const meta = JSON.parse(oembed.bodyText) as {
          title?: string;
          thumbnail_url?: string;
          duration?: number;
        };
        return {
          url: canonical,
          embedUrl: `https://player.vimeo.com/video/${vimeoId}`,
          provider: "Vimeo",
          title: meta.title?.trim() || "Vimeo Video",
          thumbnailUrl: meta.thumbnail_url ?? null,
          durationSeconds: typeof meta.duration === "number" ? meta.duration : null,
          isEmbeddable: true,
          unsupportedReason: null,
        };
      }
    } catch {
      // Fall through to honest failure
    }

    return {
      url: canonical,
      embedUrl: null,
      provider: "Vimeo",
      title: "Unavailable Vimeo video",
      thumbnailUrl: null,
      durationSeconds: null,
      isEmbeddable: false,
      unsupportedReason: "Could not verify Vimeo embed permission for this URL.",
    };
  }

  // 3. Dailymotion
  const dmId = extractDailymotionVideoId(parsed);
  if (dmId) {
    const canonical = `https://www.dailymotion.com/video/${dmId}`;
    try {
      const oembed = await safeFetchWithSsrfGuard(
        `https://www.dailymotion.com/services/oembed?format=json&url=${encodeURIComponent(
          canonical
        )}`
      );
      if (oembed.status === 200 && oembed.bodyText) {
        const meta = JSON.parse(oembed.bodyText) as {
          title?: string;
          thumbnail_url?: string;
        };
        return {
          url: canonical,
          embedUrl: `https://www.dailymotion.com/embed/video/${dmId}`,
          provider: "Dailymotion",
          title: meta.title?.trim() || "Dailymotion Video",
          thumbnailUrl: meta.thumbnail_url ?? null,
          durationSeconds: null,
          isEmbeddable: true,
          unsupportedReason: null,
        };
      }
    } catch {
      // Fall through
    }
    return {
      url: canonical,
      embedUrl: null,
      provider: "Dailymotion",
      title: "Unavailable Dailymotion video",
      thumbnailUrl: null,
      durationSeconds: null,
      isEmbeddable: false,
      unsupportedReason: "Could not verify Dailymotion embed permission for this link.",
    };
  }

  // 4. Generic safe probe for X-Frame-Options / frame-ancestors
  try {
    const head = await safeFetchWithSsrfGuard(parsed.toString(), { method: "HEAD" });
    const xfo = head.headers.get("x-frame-options")?.toLowerCase() ?? "";
    const csp = head.headers.get("content-security-policy")?.toLowerCase() ?? "";
    const contentType = head.headers.get("content-type")?.toLowerCase() ?? "";

    if (
      contentType.startsWith("video/mp4") ||
      contentType.startsWith("video/webm")
    ) {
      return {
        url: head.finalUrl,
        embedUrl: head.finalUrl,
        provider: host.replace(/^www\./, ""),
        title: parsed.pathname.split("/").pop() || "Direct video",
        thumbnailUrl: null,
        durationSeconds: null,
        isEmbeddable: true,
        unsupportedReason: null,
      };
    }

    if (xfo.includes("deny") || xfo.includes("sameorigin") || csp.includes("frame-ancestors 'none'") || csp.includes("frame-ancestors 'self'")) {
      return {
        url: head.finalUrl,
        embedUrl: null,
        provider: host.replace(/^www\./, ""),
        title: "Embed blocked by provider",
        thumbnailUrl: null,
        durationSeconds: null,
        isEmbeddable: false,
        unsupportedReason:
          "This provider blocks embedded playback outside its own player (X-Frame-Options / CSP). Try YouTube, Vimeo, or Dailymotion.",
      };
    }
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      throw err;
    }
  }

  return {
    url: parsed.toString(),
    embedUrl: null,
    provider: host.replace(/^www\./, ""),
    title: "Unsupported embed provider",
    thumbnailUrl: null,
    durationSeconds: null,
    isEmbeddable: false,
    unsupportedReason:
      "Only providers with verified inside-Intent embedded playback (YouTube, Vimeo, Dailymotion, or direct MP4/WebM links) are supported.",
  };
}
