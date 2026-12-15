import type { AppSection } from "@/styles/tokens";

export interface NavItem {
  key: AppSection;
  label: string;
  href: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { key: "dashboard", label: "Dashboard", href: "/" },
  { key: "shorts", label: "Shorts", href: "/shorts" },
  { key: "videos", label: "Videos", href: "/videos" },
  { key: "games", label: "Games", href: "/games" },
  { key: "settings", label: "Settings", href: "/settings" },
] as const;

export function getAvatarInitials(displayName?: string | null, email?: string | null): string {
  const source = displayName?.trim() || email?.trim() || "IN";
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}
