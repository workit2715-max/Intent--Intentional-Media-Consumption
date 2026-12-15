const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractYoutubeVideoId(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    return id && YT_VIDEO_ID_RE.test(id) ? id : null;
  }
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    const v = parsed.searchParams.get("v");
    if (v && YT_VIDEO_ID_RE.test(v)) return v;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") && parts[1]) {
      return YT_VIDEO_ID_RE.test(parts[1]) ? parts[1] : null;
    }
  }
  return null;
}

export function extractVimeoVideoId(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host === "vimeo.com" || host === "www.vimeo.com") {
    const first = parsed.pathname.split("/").filter(Boolean)[0];
    return first && /^\d+$/.test(first) ? first : null;
  }
  if (host === "player.vimeo.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0] === "video" && parts[1] && /^\d+$/.test(parts[1])) {
      return parts[1];
    }
  }
  return null;
}

export function extractDailymotionVideoId(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host === "dai.ly") {
    const first = parsed.pathname.split("/").filter(Boolean)[0];
    return first && /^[A-Za-z0-9]+$/.test(first) ? first : null;
  }
  if (host === "dailymotion.com" || host === "www.dailymotion.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0] === "video" && parts[1] && /^[A-Za-z0-9]+$/.test(parts[1])) {
      return parts[1];
    }
  }
  return null;
}

/**
 * Constructs canonical privacy-enhanced YouTube embed URL with IFrame Player API
 * enabled and mobile inline playback enforced.
 */
export function buildYoutubeNoCookieEmbedUrl(videoId: string): string {
  if (!YT_VIDEO_ID_RE.test(videoId)) {
    throw new Error("Invalid YouTube video ID.");
  }
  return `https://www.youtube-nocookie.com/embed/${videoId}?playsinline=1&rel=0&enablejsapi=1`;
}

export function buildYoutubeWatchUrl(videoId: string): string {
  if (!YT_VIDEO_ID_RE.test(videoId)) {
    throw new Error("Invalid YouTube video ID.");
  }
  return `https://www.youtube.com/watch?v=${videoId}`;
}
