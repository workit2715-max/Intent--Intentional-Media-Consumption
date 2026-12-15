import { isCuratedGameHost } from "@/lib/games/presets";
import { safeFetchWithSsrfGuard, UnsafeUrlError, validateSafeExternalUrl } from "@/lib/security/ssrf";
import type { GameLaunchMode } from "@/types/intent";

export { CURATED_GAME_PRESETS, isCuratedGameHost, type CuratedGamePreset } from "@/lib/games/presets";

export interface ValidatedGameResult {
  url: string;
  embedUrl: string | null;
  provider: string;
  title: string;
  launchMode: GameLaunchMode;
  unsupportedReason: string | null;
}

function inferProviderAndTitle(parsed: URL): { provider: string; title: string } {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const segments = parsed.pathname.split("/").filter(Boolean);
  const lastSlug = segments[segments.length - 1] ?? host;
  const cleanTitle = lastSlug
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .trim();
  const titleCased = cleanTitle
    ? cleanTitle.replace(/\b\w/g, (c) => c.toUpperCase())
    : host;

  if (host.includes("poki.com")) {
    return { provider: "Poki", title: titleCased || "Poki Game" };
  }
  if (host.includes("nytimes.com")) {
    return { provider: "NYT Games", title: titleCased || "NYT Puzzle" };
  }
  if (host.includes("itch.io")) {
    return { provider: "itch.io", title: titleCased || "itch.io Game" };
  }
  if (host.includes("lichess.org")) {
    return { provider: "Lichess", title: "Lichess" };
  }
  return { provider: host, title: titleCased };
}

const ALLOWED_GAME_IFRAME_HOSTS = new Set<string>([]);

function isAllowlistedGameIframeHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      ALLOWED_GAME_IFRAME_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export async function validateDailyGameUrl(
  rawUrl: string,
  customTitle?: string | null
): Promise<ValidatedGameResult> {
  const parsed = await validateSafeExternalUrl(rawUrl);
  const inferred = inferProviderAndTitle(parsed);
  const title = customTitle?.trim() || inferred.title;

  // Known web portals that intentionally open cleanly in a dedicated external browser tab
  if (isCuratedGameHost(parsed.toString())) {
    return {
      url: parsed.toString(),
      embedUrl: null,
      provider: inferred.provider,
      title,
      launchMode: "external_tab",
      unsupportedReason: null,
    };
  }

  // Probe headers with SSRF guard; unlisted providers fall back to external_tab unless explicitly allowlisted in CSP frame-src
  try {
    const head = await safeFetchWithSsrfGuard(parsed.toString(), { method: "HEAD" });
    const xfo = head.headers.get("x-frame-options")?.toLowerCase() ?? "";
    const csp = head.headers.get("content-security-policy")?.toLowerCase() ?? "";

    const blocksFraming =
      xfo.includes("deny") ||
      xfo.includes("sameorigin") ||
      csp.includes("frame-ancestors 'none'") ||
      csp.includes("frame-ancestors 'self'");

    if (
      (head.status >= 400 && head.status !== 405) ||
      blocksFraming ||
      !isAllowlistedGameIframeHost(head.finalUrl)
    ) {
      return {
        url: head.finalUrl,
        embedUrl: null,
        provider: inferred.provider,
        title,
        launchMode: "external_tab",
        unsupportedReason: null,
      };
    }

    return {
      url: head.finalUrl,
      embedUrl: head.finalUrl,
      provider: inferred.provider,
      title,
      launchMode: "iframe",
      unsupportedReason: null,
    };
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      throw err;
    }
    return {
      url: parsed.toString(),
      embedUrl: null,
      provider: inferred.provider,
      title,
      launchMode: "external_tab",
      unsupportedReason: null,
    };
  }
}
