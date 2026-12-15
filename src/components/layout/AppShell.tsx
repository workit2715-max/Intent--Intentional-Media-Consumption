"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { m } from "framer-motion";
import { DesktopTopNav } from "@/components/layout/DesktopTopNav";
import { MobileBottomDock } from "@/components/layout/MobileBottomDock";
import { MobileTopBar } from "@/components/layout/MobileTopBar";
import { PageContainer } from "@/components/layout/PageContainer";
import { NAV_ITEMS } from "@/components/layout/navConfig";
import { surfaceEnterTransition } from "@/components/providers/MotionProvider";
import type { AppSection } from "@/styles/tokens";

interface AppShellProps {
  section: AppSection;
  userName?: string | null;
  userEmail?: string | null;
  children: React.ReactNode;
}

function getSectionSurfaceClasses(section: AppSection): string {
  switch (section) {
    case "shorts":
      return "bg-gradient-to-br from-light-shorts-warm-bg via-light-shorts-peach/60 to-light-shorts-lavender dark:from-dark-shorts-warm-bg dark:via-dark-shorts-warm-bg dark:to-dark-shorts-lavender/40 text-light-on-background dark:text-dark-on-background";
    case "videos":
      return "bg-gradient-to-b from-light-videos-amber-tint via-light-videos-cream-bg to-light-videos-cream-bg dark:from-dark-videos-amber-tint dark:via-dark-videos-cream-bg dark:to-dark-videos-cream-bg text-light-videos-brown-ink dark:text-dark-videos-brown-ink";
    case "dashboard":
    case "games":
    case "settings":
      return "bg-light-background text-light-on-background dark:bg-dark-background dark:text-dark-on-background";
  }
}

export function AppShell({ section, userName, userEmail, children }: AppShellProps) {
  const router = useRouter();

  // Prefetch sibling section routes after idle so tab switches feel instant.
  React.useEffect(() => {
    const prefetchAll = () => {
      for (const item of NAV_ITEMS) {
        if (item.key !== section) {
          router.prefetch(item.href);
        }
      }
    };

    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      const id = window.requestIdleCallback(prefetchAll, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }

    const timer = setTimeout(prefetchAll, 300);
    return () => clearTimeout(timer);
  }, [router, section]);

  return (
    <>
      <div
        data-section={section}
        className={`min-h-dvh flex flex-col transition-colors duration-surface-enter ease-surface-enter ${getSectionSurfaceClasses(section)} ${section === "shorts" ? "subtle-grain" : ""}`}
      >
        <DesktopTopNav
          activeSection={section}
          userName={userName}
          userEmail={userEmail}
        />
        <MobileTopBar
          activeSection={section}
          userName={userName}
          userEmail={userEmail}
        />

        <main className="flex-1 w-full pb-32 md:pb-0">
          <m.div
            key={section}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={surfaceEnterTransition}
            className="w-full"
          >
            <PageContainer
              testId="desktop-page-container"
              className={
                section === "shorts"
                  ? "md:py-gutter-xl lg:py-section"
                  : "md:py-section"
              }
            >
              {children}
            </PageContainer>
          </m.div>
        </main>
      </div>

      <MobileBottomDock activeSection={section} />
    </>
  );
}
