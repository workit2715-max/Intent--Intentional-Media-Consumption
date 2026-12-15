"use client";

import * as React from "react";
import Link from "next/link";
import { IntentBrandMark } from "@/components/ui/Icons";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { getAvatarInitials } from "@/components/layout/navConfig";
import type { AppSection } from "@/styles/tokens";

interface MobileTopBarProps {
  activeSection: AppSection;
  userName?: string | null;
  userEmail?: string | null;
}

export function MobileTopBar({
  activeSection,
  userName,
  userEmail,
}: MobileTopBarProps) {
  const initials = getAvatarInitials(userName, userEmail);

  const headerSurface =
    activeSection === "shorts"
      ? "bg-light-shorts-warm-bg/85 dark:bg-dark-shorts-warm-bg/85"
      : activeSection === "videos"
        ? "bg-light-videos-amber-tint/80 dark:bg-dark-videos-amber-tint/85"
        : "bg-light-background/90 dark:bg-dark-background/90";

  const textInk =
    activeSection === "videos"
      ? "text-light-videos-brown-ink dark:text-dark-videos-brown-ink focus-visible:ring-light-videos-gold dark:focus-visible:ring-dark-videos-gold"
      : "text-light-on-surface dark:text-dark-on-surface focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary";

  const avatarSurface =
    activeSection === "shorts"
      ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface"
      : activeSection === "videos"
        ? "bg-light-videos-card dark:bg-dark-videos-card text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
        : "bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface";

  return (
    <header
      className={`md:hidden sticky top-0 z-30 border-b border-light-outline-variant dark:border-dark-outline-variant backdrop-blur-md transition-colors duration-surface-enter ease-surface-enter ${headerSurface}`}
    >
      <div className="px-gutter-lg h-16 flex items-center justify-between gap-gutter-md">
        <Link
          href="/"
          className={`inline-flex items-center gap-gutter-sm min-h-[44px] focus-visible:outline-none focus-visible:ring-2 rounded-sm ${textInk}`}
        >
          <IntentBrandMark size={22} />
          <span className="font-title text-title-lg tracking-tight">Intent</span>
        </Link>

        <div className="flex items-center gap-gutter-sm">
          <ThemeToggle size="mobile" section={activeSection} />
          <div
            role="img"
            aria-label={userName || userEmail || "Intent user"}
            className={`inline-flex items-center justify-center w-11 h-11 rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md ${avatarSurface}`}
          >
            <span>{initials}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
