import type { ContentClassification } from "@/types/intent";

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

// Since Oct 2024 YouTube expanded Shorts max duration to 3 minutes (180 seconds).
export const YOUTUBE_SHORTS_MAX_DURATION_SECONDS = 180;

export class CreatorResolutionError extends Error {
  constructor(
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "QUOTA_EXCEEDED"
      | "API_KEY_MISSING"
      | "UPSTREAM_ERROR",
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "CreatorResolutionError";
  }
}

export interface ParsedCreatorIdentifier {
  kind: "channel_id" | "handle" | "username" | "custom_slug";
  value: string;
}

export interface ResolvedYoutubeCreator {
  channelId: string;
  title: string;
  handle: string | null;
  avatarUrl: string | null;
}

export interface FetchedUploadCandidate {
  youtube_video_id: string;
  channel_id: string;
  title: string;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  classification: ContentClassification;
  published_at: string;
}

function getYoutubeApiKey(): string {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) {
    throw new CreatorResolutionError(
      "API_KEY_MISSING",
      "YouTube Data API key is not configured on the server.",
      500
    );
  }
  return key;
}

/**
 * Validates and parses a user-supplied YouTube channel URL, @handle, or UC... channel ID.
 * Strictly permits only http/https URLs on official youtube.com / youtu.be hosts.
 */
export function parseYoutubeCreatorInput(rawInput: string): ParsedCreatorIdentifier {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "Enter a YouTube channel URL, @handle, or channel ID.",
      400
    );
  }

  // Bare channel ID
  if (/^UC[A-Za-z0-9_-]{20,30}$/.test(trimmed)) {
    return { kind: "channel_id", value: trimmed };
  }

  // Bare @handle
  if (/^@[A-Za-z0-9._-]{3,50}$/.test(trimmed)) {
    return { kind: "handle", value: trimmed.slice(1) };
  }

  // Must parse as an official YouTube HTTP(S) URL
  const candidateUrl = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.includes(".") || trimmed.includes("/")
      ? `https://${trimmed}`
      : "";

  if (!candidateUrl) {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "Enter a valid youtube.com channel URL, @handle, or UC... channel ID.",
      400
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "Invalid URL format. Paste a youtube.com/@handle or youtube.com/channel/UC... URL.",
      400
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "Only http:// or https:// YouTube URLs are allowed.",
      400
    );
  }

  if (parsed.username || parsed.password) {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "URLs with embedded credentials are not permitted.",
      400
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(hostname)) {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "Only youtube.com and youtu.be hosts are accepted for creators.",
      400
    );
  }

  if (hostname === "youtu.be") {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "youtu.be short links point to videos. Paste a youtube.com/@handle or youtube.com/channel/... URL.",
      400
    );
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    throw new CreatorResolutionError(
      "INVALID_INPUT",
      "Include a channel handle (@name) or /channel/UC... path in the YouTube URL.",
      400
    );
  }

  const first = segments[0]!;
  if (first.startsWith("@") && /^@[A-Za-z0-9._-]{3,50}$/.test(first)) {
    return { kind: "handle", value: first.slice(1) };
  }
  if (first === "channel" && segments[1] && /^UC[A-Za-z0-9_-]{20,30}$/.test(segments[1])) {
    return { kind: "channel_id", value: segments[1] };
  }
  if (first === "user" && segments[1]) {
    return { kind: "username", value: segments[1] };
  }
  if (first === "c" && segments[1]) {
    return { kind: "custom_slug", value: segments[1] };
  }
  if (/^[A-Za-z0-9._-]{3,50}$/.test(first) && !["watch", "shorts", "playlist", "feed", "results"].includes(first.toLowerCase())) {
    return { kind: "custom_slug", value: first };
  }

  throw new CreatorResolutionError(
    "INVALID_INPUT",
    "Could not recognize a YouTube channel in that link. Try https://www.youtube.com/@handle.",
    400
  );
}

/**
 * Parses an ISO-8601 duration (e.g. PT59S, PT2M45S, PT1H02M) into whole seconds.
 */
export function parseIsoDurationSeconds(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const match = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso.trim());
  if (!match) return null;
  const days = Number(match[1] ?? "0");
  const hours = Number(match[2] ?? "0");
  const minutes = Number(match[3] ?? "0");
  const seconds = Number(match[4] ?? "0");
  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

/**
 * Converts a UC... YouTube channel ID into its UULF/UU... uploads playlist ID.
 */
export function channelIdToUploadsPlaylistId(channelId: string): string {
  if (!channelId.startsWith("UC")) {
    throw new Error(`Invalid UC channel ID: ${channelId}`);
  }
  return `UU${channelId.slice(2)}`;
}

/**
 * Classifies a YouTube upload honestly:
 * - verified_short: duration <= 180s AND Shorts URL check confirmed (or explicit Shorts probe 200)
 * - likely_short: duration <= 180s when probe was unavailable or inconclusive
 * - long_video: duration > 180s or Shorts URL explicitly redirected to /watch
 * - unknown: duration cannot be determined
 */
export function classifyYoutubeVideo(params: {
  durationSeconds: number | null;
  shortsProbeResult?: "is_short" | "redirected_watch" | "inconclusive";
  title?: string;
  description?: string;
}): ContentClassification {
  const { durationSeconds, shortsProbeResult = "inconclusive" } = params;

  if (durationSeconds === null || !Number.isFinite(durationSeconds)) {
    return "unknown";
  }

  if (durationSeconds > YOUTUBE_SHORTS_MAX_DURATION_SECONDS) {
    return "long_video";
  }

  if (shortsProbeResult === "redirected_watch") {
    return "long_video";
  }

  if (shortsProbeResult === "is_short") {
    return "verified_short";
  }

  return "likely_short";
}

interface YoutubeChannelApiResponse {
  items?: Array<{
    id: string;
    snippet?: {
      title?: string;
      customUrl?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string }>;
  };
}

async function fetchYoutubeJson<T>(url: URL): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as T & {
      error?: { code?: number; message?: string; errors?: Array<{ reason?: string }> };
    };
    if (!res.ok) {
      const reasons = body.error?.errors?.map((e) => e.reason ?? "") ?? [];
      if (
        res.status === 403 &&
        reasons.some(
          (r) =>
            r.includes("quota") ||
            r.includes("dailyLimitExceeded") ||
            r.includes("rateLimitExceeded")
        )
      ) {
        throw new CreatorResolutionError(
          "QUOTA_EXCEEDED",
          "YouTube's daily API quota has been reached for today. Try again after midnight Pacific Time when YouTube's quota resets.",
          429
        );
      }
      throw new CreatorResolutionError(
        "UPSTREAM_ERROR",
        body.error?.message ?? `YouTube API request failed (${res.status}).`,
        502
      );
    }
    return body;
  } catch (err) {
    if (err instanceof CreatorResolutionError) throw err;
    throw new CreatorResolutionError(
      "UPSTREAM_ERROR",
      "Could not reach YouTube right now. Check your connection and try again.",
      502
    );
  } finally {
    clearTimeout(timeout);
  }
}

export const CHANNEL_UPLOADS_CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const creatorLookupCache = new Map<string, CacheEntry<ResolvedYoutubeCreator>>();
const channelUploadsCache = new Map<string, CacheEntry<FetchedUploadCandidate[]>>();
const inflightChannelFetches = new Map<string, Promise<FetchedUploadCandidate[]>>();

export function clearYoutubeServerCachesForTest(): void {
  creatorLookupCache.clear();
  channelUploadsCache.clear();
  inflightChannelFetches.clear();
}

export interface SharedChannelUploadsCacheAdapter {
  getCached: (channelIds: string[]) => Promise<Map<string, FetchedUploadCandidate[]>>;
  setCached: (channelId: string, items: FetchedUploadCandidate[]) => Promise<void>;
}

export async function resolveYoutubeCreator(rawInput: string): Promise<ResolvedYoutubeCreator> {
  const apiKey = getYoutubeApiKey();
  const parsed = parseYoutubeCreatorInput(rawInput);

  const cacheKey = `${parsed.kind}:${parsed.value.toLowerCase()}`;
  const now = Date.now();
  const hit = creatorLookupCache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }

  const channelUrl = new URL(`${YOUTUBE_API_BASE}/channels`);
  channelUrl.searchParams.set("part", "snippet");
  channelUrl.searchParams.set("key", apiKey);

  if (parsed.kind === "channel_id") {
    channelUrl.searchParams.set("id", parsed.value);
  } else if (parsed.kind === "handle" || parsed.kind === "custom_slug") {
    // Always resolve handles/custom slugs via channels.list (1 quota unit), never search.list (100 units)
    channelUrl.searchParams.set("forHandle", parsed.value);
  } else {
    channelUrl.searchParams.set("forUsername", parsed.value);
  }

  let data = await fetchYoutubeJson<YoutubeChannelApiResponse>(channelUrl);
  let channel = data.items?.[0];

  if (!channel && parsed.kind === "custom_slug") {
    const legacyUrl = new URL(`${YOUTUBE_API_BASE}/channels`);
    legacyUrl.searchParams.set("part", "snippet");
    legacyUrl.searchParams.set("forUsername", parsed.value);
    legacyUrl.searchParams.set("key", apiKey);
    data = await fetchYoutubeJson<YoutubeChannelApiResponse>(legacyUrl);
    channel = data.items?.[0];
  }

  if (!channel) {
    throw new CreatorResolutionError(
      "NOT_FOUND",
      "No YouTube channel matched that URL, handle, or channel ID.",
      404
    );
  }

  const thumbs = channel.snippet?.thumbnails;
  // Prefer smallest YouTube avatar (88x88 / 240x240) to minimize bandwidth without image optimization
  const avatarUrl = thumbs?.default?.url ?? thumbs?.medium?.url ?? thumbs?.high?.url ?? null;

  const resolved: ResolvedYoutubeCreator = {
    channelId: channel.id,
    title: channel.snippet?.title?.trim() || parsed.value,
    handle: channel.snippet?.customUrl?.trim() || null,
    avatarUrl,
  };
  creatorLookupCache.set(cacheKey, {
    expiresAt: now + CHANNEL_UPLOADS_CACHE_TTL_MS,
    value: resolved,
  });
  return resolved;
}

async function probeIsYoutubeShort(
  videoId: string
): Promise<"is_short" | "redirected_watch" | "inconclusive"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`, {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
      cache: "no-store",
    });
    if (res.status === 200) {
      return "is_short";
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") ?? "";
      if (location.includes("/watch")) {
        return "redirected_watch";
      }
      if (location.includes("/shorts/")) {
        return "is_short";
      }
    }
    return "inconclusive";
  } catch {
    return "inconclusive";
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSingleChannelRecentUploads(params: {
  channelId: string;
  apiKey: string;
  fetchCutoffMs: number;
}): Promise<FetchedUploadCandidate[]> {
  let uploadsId: string;
  try {
    uploadsId = channelIdToUploadsPlaylistId(params.channelId);
  } catch {
    return [];
  }

  interface PlaylistItem {
    contentDetails?: { videoId?: string; videoPublishedAt?: string };
    snippet?: {
      channelId?: string;
      title?: string;
      publishedAt?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }

  const recentEntries: Array<{
    videoId: string;
    channelId: string;
    title: string;
    publishedAt: string;
    thumbnailUrl: string | null;
  }> = [];

  let nextPageToken: string | undefined;
  let keepPaging = true;
  let pages = 0;

  while (keepPaging && pages < 4) {
    pages += 1;
    const plUrl = new URL(`${YOUTUBE_API_BASE}/playlistItems`);
    plUrl.searchParams.set("part", "snippet,contentDetails");
    plUrl.searchParams.set("playlistId", uploadsId);
    plUrl.searchParams.set("maxResults", "50");
    plUrl.searchParams.set("key", params.apiKey);
    if (nextPageToken) plUrl.searchParams.set("pageToken", nextPageToken);

    let resData: { items?: PlaylistItem[]; nextPageToken?: string };
    try {
      resData = await fetchYoutubeJson<{ items?: PlaylistItem[]; nextPageToken?: string }>(plUrl);
    } catch (err) {
      if (err instanceof CreatorResolutionError && err.code === "QUOTA_EXCEEDED") {
        throw err;
      }
      break;
    }

    const items = resData.items ?? [];
    if (items.length === 0) break;

    let sawOlderThanWindow = false;
    for (const item of items) {
      const videoId = item.contentDetails?.videoId;
      const pubIso = item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt;
      if (!videoId || !pubIso) continue;

      const pubMs = Date.parse(pubIso);
      if (!Number.isFinite(pubMs)) continue;

      if (pubMs < params.fetchCutoffMs) {
        sawOlderThanWindow = true;
        continue;
      }

      const thumbs = item.snippet?.thumbnails;
      recentEntries.push({
        videoId,
        channelId: params.channelId,
        title: item.snippet?.title?.trim() || "Untitled",
        publishedAt: new Date(pubMs).toISOString(),
        // Prefer small/medium thumbnail sizes directly from YouTube CDN
        thumbnailUrl:
          thumbs?.medium?.url ?? thumbs?.default?.url ?? thumbs?.high?.url ?? null,
      });
    }

    nextPageToken = resData.nextPageToken;
    if (sawOlderThanWindow || !nextPageToken) {
      keepPaging = false;
    }
  }

  if (recentEntries.length === 0) return [];

  const uniqueMap = new Map<string, (typeof recentEntries)[number]>();
  for (const entry of recentEntries) {
    if (!uniqueMap.has(entry.videoId)) {
      uniqueMap.set(entry.videoId, entry);
    }
  }

  const allIds = Array.from(uniqueMap.keys());
  const durationMap = new Map<string, number | null>();
  const titleMap = new Map<string, string>();
  const thumbMap = new Map<string, string | null>();

  for (let i = 0; i < allIds.length; i += 50) {
    const chunk = allIds.slice(i, i + 50);
    const vidUrl = new URL(`${YOUTUBE_API_BASE}/videos`);
    vidUrl.searchParams.set("part", "snippet,contentDetails");
    vidUrl.searchParams.set("id", chunk.join(","));
    vidUrl.searchParams.set("key", params.apiKey);

    const vidData = await fetchYoutubeJson<{
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          thumbnails?: {
            default?: { url?: string };
            medium?: { url?: string };
            high?: { url?: string };
          };
        };
        contentDetails?: { duration?: string };
      }>;
    }>(vidUrl);

    for (const v of vidData.items ?? []) {
      durationMap.set(v.id, parseIsoDurationSeconds(v.contentDetails?.duration));
      if (v.snippet?.title) titleMap.set(v.id, v.snippet.title.trim());
      const t =
        v.snippet?.thumbnails?.medium?.url ??
        v.snippet?.thumbnails?.default?.url ??
        v.snippet?.thumbnails?.high?.url ??
        null;
      if (t) thumbMap.set(v.id, t);
    }
  }

  const probeTargets = allIds.filter((id) => {
    const dur = durationMap.get(id) ?? null;
    return dur !== null && dur <= YOUTUBE_SHORTS_MAX_DURATION_SECONDS;
  });

  const probeMap = new Map<string, "is_short" | "redirected_watch" | "inconclusive">();
  const cappedProbeIds = probeTargets.slice(0, 40);
  for (let i = 0; i < cappedProbeIds.length; i += 8) {
    const batch = cappedProbeIds.slice(i, i + 8);
    const results = await Promise.all(
      batch.map(async (id) => [id, await probeIsYoutubeShort(id)] as const)
    );
    for (const [id, result] of results) {
      probeMap.set(id, result);
    }
  }

  return Array.from(uniqueMap.values()).map((entry) => {
    const durationSeconds = durationMap.get(entry.videoId) ?? null;
    const classification = classifyYoutubeVideo({
      durationSeconds,
      shortsProbeResult: probeMap.get(entry.videoId) ?? "inconclusive",
      title: titleMap.get(entry.videoId) ?? entry.title,
    });
    return {
      youtube_video_id: entry.videoId,
      channel_id: entry.channelId,
      title: titleMap.get(entry.videoId) ?? entry.title,
      thumbnail_url: thumbMap.get(entry.videoId) ?? entry.thumbnailUrl,
      duration_seconds: durationSeconds,
      classification,
      published_at: entry.publishedAt,
    };
  });
}

export async function fetchRolling24hUploadsForCreators(params: {
  channelIds: string[];
  windowStartIso: string;
  sharedCache?: SharedChannelUploadsCacheAdapter;
}): Promise<FetchedUploadCandidate[]> {
  const apiKey = getYoutubeApiKey();
  const windowStartMs = Date.parse(params.windowStartIso);
  const uniqueChannelIds = Array.from(new Set(params.channelIds.filter(Boolean)));
  if (uniqueChannelIds.length === 0) return [];

  const now = Date.now();
  // Fetch slightly wider (windowStart - 10m TTL) so two users sharing the 10-minute cache
  // within different rolling 24h windows still have complete coverage without refetching.
  const cacheCutoffMs = Math.min(windowStartMs - CHANNEL_UPLOADS_CACHE_TTL_MS, now - 25 * 3600 * 1000);

  const perChannelResults = new Map<string, FetchedUploadCandidate[]>();
  const missingFromMemory: string[] = [];

  for (const cid of uniqueChannelIds) {
    const memHit = channelUploadsCache.get(cid);
    if (memHit && memHit.expiresAt > now) {
      perChannelResults.set(cid, memHit.value);
    } else {
      missingFromMemory.push(cid);
    }
  }

  let missingAfterShared = missingFromMemory;
  if (missingFromMemory.length > 0 && params.sharedCache) {
    try {
      const dbHits = await params.sharedCache.getCached(missingFromMemory);
      missingAfterShared = [];
      for (const cid of missingFromMemory) {
        const found = dbHits.get(cid);
        if (found) {
          perChannelResults.set(cid, found);
          channelUploadsCache.set(cid, {
            expiresAt: now + CHANNEL_UPLOADS_CACHE_TTL_MS,
            value: found,
          });
        } else {
          missingAfterShared.push(cid);
        }
      }
    } catch {
      // Fall through cleanly if shared DB cache is temporarily unreachable
      missingAfterShared = missingFromMemory;
    }
  }

  for (const cid of missingAfterShared) {
    let inflight = inflightChannelFetches.get(cid);
    if (!inflight) {
      inflight = fetchSingleChannelRecentUploads({
        channelId: cid,
        apiKey,
        fetchCutoffMs: cacheCutoffMs,
      })
        .then(async (items) => {
          channelUploadsCache.set(cid, {
            expiresAt: Date.now() + CHANNEL_UPLOADS_CACHE_TTL_MS,
            value: items,
          });
          if (params.sharedCache) {
            await params.sharedCache.setCached(cid, items).catch(() => undefined);
          }
          return items;
        })
        .finally(() => {
          inflightChannelFetches.delete(cid);
        });
      inflightChannelFetches.set(cid, inflight);
    }

    const items = await inflight;
    perChannelResults.set(cid, items);
  }

  // Merge and strictly apply the caller's rolling 24h boundary without caching any per-user state
  const seenVideos = new Set<string>();
  const output: FetchedUploadCandidate[] = [];
  for (const cid of uniqueChannelIds) {
    for (const candidate of perChannelResults.get(cid) ?? []) {
      const pubMs = Date.parse(candidate.published_at);
      if (!Number.isFinite(pubMs) || pubMs < windowStartMs) continue;
      if (seenVideos.has(candidate.youtube_video_id)) continue;
      seenVideos.add(candidate.youtube_video_id);
      output.push(candidate);
    }
  }

  return output;
}
