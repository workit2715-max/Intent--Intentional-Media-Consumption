/**
 * Safely parses a URL string and permits only http: or https: schemes.
 * Returns the normalized URL string, or null for any javascript:, data:, or malformed URL.
 */
export function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
