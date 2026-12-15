import * as React from "react";

/**
 * Shared Stitch desktop page container (`max-width: 1280px`, centered,
 * `24px` horizontal gutter on tablet `md`, `32px` on desktop `lg+`).
 * Used by both `DesktopTopNav` and `AppShell` so the nav inner edges and
 * page content align across all routes while preserving full-bleed mobile.
 */
export const DESKTOP_CONTAINER_CLASSES =
  "w-full md:max-w-[1280px] md:mx-auto md:px-gutter-lg lg:px-page-margin";

interface PageContainerProps {
  children: React.ReactNode;
  className?: string;
  testId?: string;
}

export function PageContainer({
  children,
  className = "",
  testId,
}: PageContainerProps) {
  return (
    <div
      data-testid={testId}
      className={`${DESKTOP_CONTAINER_CLASSES} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
