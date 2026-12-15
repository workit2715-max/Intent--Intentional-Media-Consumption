"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { syncThemeCookie } from "@/components/providers/ThemeProvider";
import { MoonIcon, SunIcon } from "@/components/ui/Icons";
import type { AppSection } from "@/styles/tokens";

interface ThemeToggleProps {
  size?: "desktop" | "mobile";
  section?: AppSection;
}

export function ThemeToggle({ size = "desktop", section = "dashboard" }: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();

  const handleToggle = () => {
    const isCurrentlyDark =
      resolvedTheme === "dark" ||
      (typeof document !== "undefined" && document.documentElement.classList.contains("dark"));
    const next = isCurrentlyDark ? "light" : "dark";
    syncThemeCookie(next);
    setTheme(next);
  };

  const sizeClasses = size === "mobile" ? "w-11 h-11" : "w-9 h-9";
  const iconSize = size === "mobile" ? 20 : 18;

  const surfaceClasses =
    section === "shorts"
      ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
      : section === "videos"
        ? "bg-light-videos-card dark:bg-dark-videos-card text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint dark:hover:bg-dark-videos-amber-tint focus-visible:ring-light-videos-gold dark:focus-visible:ring-dark-videos-gold"
        : "bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary";

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label="Toggle color theme"
      data-testid={`theme-toggle-${size}`}
      className={`inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 active:scale-[0.96] ${sizeClasses} ${surfaceClasses}`}
    >
      <span className="dark:hidden">
        <MoonIcon size={iconSize} />
      </span>
      <span className="hidden dark:inline">
        <SunIcon size={iconSize} />
      </span>
    </button>
  );
}
