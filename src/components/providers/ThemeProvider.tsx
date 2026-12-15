"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { THEME_COOKIE_NAME } from "@/styles/tokens";

export function syncThemeCookie(theme: string) {
  if (typeof document === "undefined") return;
  const value = theme === "dark" ? "dark" : "light";
  const secureFlag =
    typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${THEME_COOKIE_NAME}=${value}; path=/; max-age=31536000; SameSite=Lax${secureFlag}`;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="light"
      enableSystem={false}
      storageKey={THEME_COOKIE_NAME}
    >
      {children}
    </NextThemesProvider>
  );
}
