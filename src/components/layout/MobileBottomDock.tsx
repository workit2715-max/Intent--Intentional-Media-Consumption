"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { m } from "framer-motion";
import {
  DashboardIcon,
  GamesIcon,
  ShortsIcon,
  TuneIcon,
  VideosIcon,
} from "@/components/ui/Icons";
import { NAV_ITEMS } from "@/components/layout/navConfig";
import { stateChangeTransition } from "@/components/providers/MotionProvider";
import type { AppSection } from "@/styles/tokens";

interface MobileBottomDockProps {
  activeSection: AppSection;
}

function DockIcon({
  section,
  filled,
  className = "",
}: {
  section: AppSection;
  filled: boolean;
  className?: string;
}) {
  switch (section) {
    case "dashboard":
      return <DashboardIcon size={20} filled={filled} className={className} />;
    case "shorts":
      return <ShortsIcon size={20} filled={filled} className={className} />;
    case "videos":
      return <VideosIcon size={20} filled={filled} className={className} />;
    case "games":
      return <GamesIcon size={20} filled={filled} className={className} />;
    case "settings":
      return <TuneIcon size={20} filled={filled} className={className} />;
  }
}

function getActivePillClasses(section: AppSection): string {
  switch (section) {
    case "shorts":
      return "bg-light-shorts-coral-container text-light-on-shorts-coral-container dark:bg-dark-shorts-coral-container dark:text-dark-on-shorts-coral-container focus-visible:ring-light-shorts-coral";
    case "videos":
      return "bg-light-videos-gold-container text-light-on-videos-gold-container dark:bg-dark-videos-gold-container dark:text-dark-on-videos-gold-container focus-visible:ring-light-videos-gold";
    case "games":
      return "bg-light-games-violet-container text-light-on-games-violet-container dark:bg-dark-games-violet-container dark:text-dark-on-games-violet-container focus-visible:ring-light-games-violet dark:focus-visible:ring-dark-games-violet";
    case "dashboard":
    case "settings":
      return "bg-light-surface-container dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary";
  }
}

function getActiveIconAndLabelClasses(section: AppSection): { icon: string; label: string } {
  switch (section) {
    case "shorts":
      return {
        icon: "text-light-shorts-coral dark:text-dark-shorts-coral",
        label: "text-light-on-shorts-coral-container dark:text-dark-shorts-coral",
      };
    case "videos":
      return {
        icon: "text-light-videos-amber dark:text-dark-videos-gold",
        label: "text-light-on-videos-gold-container dark:text-dark-on-videos-gold-container",
      };
    case "games":
      return {
        icon: "text-light-games-violet dark:text-dark-games-violet",
        label: "text-light-on-games-violet-container dark:text-dark-games-violet",
      };
    case "dashboard":
    case "settings":
      return {
        icon: "text-light-on-surface dark:text-dark-on-surface",
        label: "text-light-on-surface dark:text-dark-on-surface",
      };
  }
}

function getInactiveHoverClasses(itemSection: AppSection, activeSection: AppSection): string {
  const baseMuted =
    activeSection === "videos"
      ? "text-light-videos-brown-muted dark:text-dark-videos-brown-muted"
      : "text-light-on-surface-variant dark:text-dark-on-surface-variant";

  switch (itemSection) {
    case "shorts":
      return `${baseMuted} hover:text-light-shorts-coral dark:hover:text-dark-shorts-coral focus-visible:ring-light-shorts-coral`;
    case "videos":
      return `${baseMuted} hover:text-light-videos-gold dark:hover:text-dark-videos-gold focus-visible:ring-light-videos-gold`;
    case "games":
      return `${baseMuted} hover:text-light-games-violet dark:hover:text-dark-games-violet focus-visible:ring-light-games-violet dark:focus-visible:ring-dark-games-violet`;
    case "dashboard":
    case "settings":
      return `${baseMuted} hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary`;
  }
}

export function MobileBottomDock({ activeSection }: MobileBottomDockProps) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const dockSurface =
    activeSection === "shorts"
      ? "bg-light-shorts-plum-card/90 dark:bg-dark-shorts-plum-card/90"
      : activeSection === "videos"
        ? "bg-light-videos-card/90 dark:bg-dark-videos-card/90"
        : "bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90";

  if (!mounted || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      data-testid="mobile-dock-portal"
      style={{ bottom: "calc(12px + env(safe-area-inset-bottom, 0px))" }}
      className="md:hidden fixed inset-x-0 z-40 flex justify-center px-2 pointer-events-none"
    >
      <nav
        aria-label="Primary mobile dock"
        className={`pointer-events-auto max-w-full inline-flex items-center gap-0.5 sm:gap-1 p-1 sm:p-1.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant backdrop-blur-md shadow-[0_8px_28px_rgba(0,0,0,0.10)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)] transition-colors duration-surface-enter ease-surface-enter ${dockSurface}`}
      >
        {NAV_ITEMS.map((item) => {
          const isActive = item.key === activeSection;
          const activeColors = getActiveIconAndLabelClasses(item.key);

          return (
            <Link
              key={item.key}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              className={`relative min-h-[44px] rounded-full inline-flex items-center justify-center gap-1 sm:gap-1.5 font-label text-label-md transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 active:scale-[0.97] ${
                isActive
                  ? `px-2.5 sm:px-gutter-md ${getActivePillClasses(item.key)}`
                  : `min-w-[44px] px-1.5 sm:px-2.5 ${getInactiveHoverClasses(item.key, activeSection)}`
              }`}
            >
              <DockIcon
                section={item.key}
                filled={isActive}
                className={isActive ? activeColors.icon : ""}
              />
              {isActive ? (
                <m.span
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={stateChangeTransition}
                  className={activeColors.label}
                >
                  {item.label}
                </m.span>
              ) : null}
            </Link>
          );
        })}
      </nav>
    </div>,
    document.body
  );
}
