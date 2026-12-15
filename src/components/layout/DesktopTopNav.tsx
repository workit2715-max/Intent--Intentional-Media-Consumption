"use client";

import * as React from "react";
import Link from "next/link";
import { m } from "framer-motion";
import { IntentBrandMark } from "@/components/ui/Icons";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { PageContainer } from "@/components/layout/PageContainer";
import { NAV_ITEMS, getAvatarInitials } from "@/components/layout/navConfig";
import { stateChangeTransition } from "@/components/providers/MotionProvider";
import type { AppSection } from "@/styles/tokens";

interface DesktopTopNavProps {
  activeSection: AppSection;
  userName?: string | null;
  userEmail?: string | null;
}

export function DesktopTopNav({
  activeSection,
  userName,
  userEmail,
}: DesktopTopNavProps) {
  const initials = getAvatarInitials(userName, userEmail);

  const headerSurface =
    activeSection === "shorts"
      ? "bg-light-shorts-warm-bg/80 dark:bg-dark-shorts-warm-bg/85"
      : activeSection === "videos"
        ? "bg-light-videos-amber-tint/75 dark:bg-dark-videos-amber-tint/85"
        : "bg-light-surface/85 dark:bg-dark-surface/85";

  const brandText =
    activeSection === "videos"
      ? "text-light-videos-brown-ink dark:text-dark-videos-brown-ink focus-visible:ring-light-videos-gold dark:focus-visible:ring-dark-videos-gold"
      : "text-light-on-surface dark:text-dark-on-surface focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary";

  const activePillClasses =
    activeSection === "shorts"
      ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface"
      : activeSection === "videos"
        ? "bg-light-videos-card dark:bg-dark-videos-card border border-light-outline-variant dark:border-dark-outline-variant text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
        : "bg-light-surface-container dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface";

  const inactiveLinkClasses =
    activeSection === "shorts"
      ? "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-shorts-plum-card/70 dark:hover:bg-dark-shorts-plum-card"
      : activeSection === "videos"
        ? "text-light-videos-brown-muted dark:text-dark-videos-brown-muted hover:text-light-videos-brown-ink dark:hover:text-dark-videos-brown-ink hover:bg-light-videos-card/70 dark:hover:bg-dark-videos-card"
        : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container";

  const avatarSurface =
    activeSection === "shorts"
      ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface"
      : activeSection === "videos"
        ? "bg-light-videos-card dark:bg-dark-videos-card text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
        : "bg-light-surface-container dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface";

  return (
    <header
      className={`hidden md:block sticky top-0 z-30 border-b border-light-outline-variant dark:border-dark-outline-variant backdrop-blur-md transition-colors duration-surface-enter ease-surface-enter ${headerSurface}`}
    >
      <PageContainer
        testId="desktop-nav-container"
        className="h-16 flex items-center justify-between gap-gutter-lg"
      >
        <Link
          href="/"
          className={`inline-flex items-center gap-gutter-sm focus-visible:outline-none focus-visible:ring-2 rounded-sm ${brandText}`}
        >
          <IntentBrandMark size={24} />
          <span className="font-title text-title-lg tracking-tight">Intent</span>
        </Link>

        <nav aria-label="Primary desktop navigation" className="flex items-center gap-gutter-xs">
          {NAV_ITEMS.map((item) => {
            const isActive = item.key === activeSection;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`relative px-gutter-md py-gutter-xs rounded-full font-label text-label-lg transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                  isActive
                    ? "text-light-on-surface dark:text-dark-on-surface"
                    : inactiveLinkClasses
                }`}
              >
                {isActive ? (
                  <m.span
                    layoutId="desktop-active-nav-pill"
                    transition={stateChangeTransition}
                    className={`absolute inset-0 rounded-full -z-10 ${activePillClasses}`}
                    aria-hidden="true"
                  />
                ) : null}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-gutter-sm">
          <ThemeToggle size="desktop" section={activeSection} />
          <div
            role="img"
            aria-label={userName || userEmail || "Intent user"}
            className={`inline-flex items-center justify-center w-9 h-9 rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md ${avatarSurface}`}
          >
            <span>{initials}</span>
          </div>
        </div>
      </PageContainer>
    </header>
  );
}
