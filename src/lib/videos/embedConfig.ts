import {
  buildYoutubeNoCookieEmbedUrl,
  buildYoutubeWatchUrl,
  extractDailymotionVideoId,
  extractVimeoVideoId,
  extractYoutubeVideoId,
} from "@/lib/videos/parsers";

export const YOUTUBE_EMBED_SANDBOX =
  "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms";

export const YOUTUBE_EMBED_ALLOW =
  "autoplay; encrypted-media; picture-in-picture; fullscreen; compute-pressure";

export const STRICT_PROVIDER_EMBED_SANDBOX =
  "allow-scripts allow-same-origin allow-presentation";

export const STRICT_PROVIDER_EMBED_ALLOW =
  "autoplay; encrypted-media; picture-in-picture; fullscreen";

export const EMBED_REFERRER_POLICY = "strict-origin-when-cross-origin" as const;

export type VideoPlaybackKind = "youtube" | "direct_media" | "provider_iframe" | "unsupported";

export interface VideoPlaybackSpec {
  kind: VideoPlaybackKind;
  providerLabel: string;
  openUrl: string;
  openButtonLabel: string;
  embedSrc: string | null;
  youtubeVideoId: string | null;
  sandbox: string;
  allow: string;
  referrerPolicy: typeof EMBED_REFERRER_POLICY;
  unsupportedReason: string | null;
}

function tryParseUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isDirectMediaUrl(raw: string): boolean {
  const parsed = tryParseUrl(raw);
  if (!parsed) return false;
  const pathname = parsed.pathname.toLowerCase();
  return pathname.endsWith(".mp4") || pathname.endsWith(".webm");
}

export function mapYoutubePlayerErrorReason(errorCode: number): string {
  switch (errorCode) {
    case 101:
    case 150:
      return "The uploader disabled embedded playback for this video. Watch it directly on YouTube.";
    case 153:
      return "YouTube blocked embedded playback for this video or embed configuration (Error 153). You can still open it on YouTube.";
    case 100:
      return "This YouTube video is private or no longer available.";
    case 5:
      return "This video cannot play inside the embedded HTML5 player on this browser.";
    case 2:
      return "This YouTube video identifier could not be loaded in the player.";
    default:
      return "This video could not be played in the embedded player.";
  }
}

/**
 * Resolves a server-stored selection into a strict playback configuration.
 * For YouTube selections, re-extracts the 11-character ID and enforces
 * `youtube-nocookie.com/embed/<id>?playsinline=1&rel=0&enablejsapi=1`.
 */
export function resolveVideoPlaybackSpec(selection: {
  url: string;
  embed_url: string | null;
  provider: string;
  is_embeddable: boolean;
  unsupported_reason: string | null;
}): VideoPlaybackSpec {
  const safeWatchUrl = tryParseUrl(selection.url)?.toString() ?? "#";
  const safeEmbedParsed = tryParseUrl(selection.embed_url);
  const watchParsed = tryParseUrl(selection.url);

  const ytId =
    (watchParsed ? extractYoutubeVideoId(watchParsed) : null) ??
    (safeEmbedParsed ? extractYoutubeVideoId(safeEmbedParsed) : null);

  if (!selection.is_embeddable) {
    return {
      kind: "unsupported",
      providerLabel: selection.provider || "Provider",
      openUrl: ytId ? buildYoutubeWatchUrl(ytId) : safeWatchUrl,
      openButtonLabel: ytId ? "Open on YouTube" : `Open on ${selection.provider || "source"}`,
      embedSrc: null,
      youtubeVideoId: ytId,
      sandbox: STRICT_PROVIDER_EMBED_SANDBOX,
      allow: STRICT_PROVIDER_EMBED_ALLOW,
      referrerPolicy: EMBED_REFERRER_POLICY,
      unsupportedReason:
        selection.unsupported_reason ??
        "Embedded playback is blocked or unsupported for this video.",
    };
  }

  if (ytId) {
    return {
      kind: "youtube",
      providerLabel: "YouTube",
      openUrl: buildYoutubeWatchUrl(ytId),
      openButtonLabel: "Open on YouTube",
      embedSrc: buildYoutubeNoCookieEmbedUrl(ytId),
      youtubeVideoId: ytId,
      sandbox: YOUTUBE_EMBED_SANDBOX,
      allow: YOUTUBE_EMBED_ALLOW,
      referrerPolicy: EMBED_REFERRER_POLICY,
      unsupportedReason: null,
    };
  }

  const target = safeEmbedParsed?.toString() ?? safeWatchUrl;
  if (isDirectMediaUrl(target)) {
    return {
      kind: "direct_media",
      providerLabel: selection.provider || "Direct Video",
      openUrl: safeWatchUrl,
      openButtonLabel: "Open direct video",
      embedSrc: target,
      youtubeVideoId: null,
      sandbox: STRICT_PROVIDER_EMBED_SANDBOX,
      allow: STRICT_PROVIDER_EMBED_ALLOW,
      referrerPolicy: EMBED_REFERRER_POLICY,
      unsupportedReason: null,
    };
  }

  const vimeoId =
    (watchParsed ? extractVimeoVideoId(watchParsed) : null) ??
    (safeEmbedParsed ? extractVimeoVideoId(safeEmbedParsed) : null);
  if (vimeoId) {
    return {
      kind: "provider_iframe",
      providerLabel: "Vimeo",
      openUrl: `https://vimeo.com/${vimeoId}`,
      openButtonLabel: "Open on Vimeo",
      embedSrc: `https://player.vimeo.com/video/${vimeoId}`,
      youtubeVideoId: null,
      sandbox: STRICT_PROVIDER_EMBED_SANDBOX,
      allow: STRICT_PROVIDER_EMBED_ALLOW,
      referrerPolicy: EMBED_REFERRER_POLICY,
      unsupportedReason: null,
    };
  }

  const dmId =
    (watchParsed ? extractDailymotionVideoId(watchParsed) : null) ??
    (safeEmbedParsed ? extractDailymotionVideoId(safeEmbedParsed) : null);
  if (dmId) {
    return {
      kind: "provider_iframe",
      providerLabel: "Dailymotion",
      openUrl: `https://www.dailymotion.com/video/${dmId}`,
      openButtonLabel: "Open on Dailymotion",
      embedSrc: `https://www.dailymotion.com/embed/video/${dmId}`,
      youtubeVideoId: null,
      sandbox: STRICT_PROVIDER_EMBED_SANDBOX,
      allow: STRICT_PROVIDER_EMBED_ALLOW,
      referrerPolicy: EMBED_REFERRER_POLICY,
      unsupportedReason: null,
    };
  }

  return {
    kind: "unsupported",
    providerLabel: selection.provider || "Provider",
    openUrl: safeWatchUrl,
    openButtonLabel: `Open on ${selection.provider || "source"}`,
    embedSrc: null,
    youtubeVideoId: null,
    sandbox: STRICT_PROVIDER_EMBED_SANDBOX,
    allow: STRICT_PROVIDER_EMBED_ALLOW,
    referrerPolicy: EMBED_REFERRER_POLICY,
    unsupportedReason:
      selection.unsupported_reason ??
      "Embedded playback is unavailable for this URL. Open it directly instead.",
  };
}
