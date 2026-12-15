const SAFE_ORIGIN = "http://intent.local";

/**
 * Validates that a `next` redirect parameter resolves to a safe same-origin
 * relative path (never protocol-relative `//`, backslashes, or external URLs).
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed) return "/";

  // Block backslashes, control chars, or non-leading-slash destinations
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return "/";
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  if (/^\/+[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return "/";

  try {
    const parsed = new URL(trimmed, SAFE_ORIGIN);
    if (parsed.origin !== SAFE_ORIGIN) return "/";
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

export function buildOAuthCallbackUrl(origin: string, nextPath: string | null | undefined): string {
  const safeNext = sanitizeNextPath(nextPath);
  const url = new URL("/auth/callback", origin);
  if (safeNext !== "/") {
    url.searchParams.set("next", safeNext);
  }
  return url.toString();
}

export function mapAuthErrorCodeToMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  switch (code) {
    case "oauth_denied":
    case "access_denied":
      return "Google sign-in was cancelled before finishing. Try again whenever you're ready.";
    case "oauth_provider_error":
    case "server_error":
    case "temporarily_unavailable":
      return "Google could not complete sign-in right now. Please try again or use an email link instead.";
    case "missing_code":
    case "auth_callback_failed":
    case "auth_confirm_failed":
      return "We couldn't finish signing you in from that link. Please try signing in again.";
    default:
      return "Sign-in couldn't be completed right now. Please try again.";
  }
}
