"use client";

import * as React from "react";
import { Drawer } from "vaul";
import { CloseIcon } from "@/components/ui/Icons";

interface BottomSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: string;
  title: string;
  description?: string;
  /** Places the sheet safely above the fixed mobile dock with scrollable interior. */
  aboveDock?: boolean;
  children: React.ReactNode;
}

export function BottomSheet({
  open,
  onOpenChange,
  eyebrow,
  title,
  description,
  aboveDock = false,
  children,
}: BottomSheetProps) {
  const positionClasses = aboveDock
    ? "w-[calc(100%-24px)] max-w-[390px] rounded-card border"
    : "bottom-0 w-full max-w-[390px] max-h-[90dvh] rounded-t-xl border-t border-x";

  const positionStyle: React.CSSProperties | undefined = aboveDock
    ? {
        bottom: "calc(82px + env(safe-area-inset-bottom, 0px))",
        top: "auto",
        maxHeight: "calc(100dvh - 98px - env(safe-area-inset-bottom, 0px))",
        touchAction: "auto",
      }
    : undefined;

  return (
    <Drawer.Root handleOnly open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-light-on-surface/25 dark:bg-dark-surface-dim/65 backdrop-blur-sm" />
        <Drawer.Content
          aria-describedby={description ? undefined : undefined}
          data-intent-above-dock={aboveDock ? "true" : undefined}
          style={positionStyle}
          className={`fixed inset-x-0 z-50 mx-auto border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low pt-gutter-sm shadow-[0_-12px_40px_rgba(0,0,0,0.12)] dark:shadow-[0_-16px_48px_rgba(0,0,0,0.5)] flex flex-col focus:outline-none ${positionClasses}`}
        >
          <div className="shrink-0 px-gutter-lg pb-gutter-sm flex flex-col gap-gutter-sm">
            <Drawer.Handle
              aria-label="Drag to dismiss sheet"
              className="w-full py-gutter-xs flex justify-center cursor-grab active:cursor-grabbing touch-none"
            >
              <span
                className="w-10 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
                aria-hidden="true"
              />
            </Drawer.Handle>

            <div className="flex items-start justify-between gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs min-w-0">
                {eyebrow ? (
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {eyebrow}
                  </span>
                ) : null}
                <Drawer.Title className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                  {title}
                </Drawer.Title>
                {description ? (
                  <Drawer.Description className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {description}
                  </Drawer.Description>
                ) : (
                  <Drawer.Description className="sr-only">{title}</Drawer.Description>
                )}
              </div>

              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="Close sheet"
                className="shrink-0 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
              >
                <CloseIcon size={20} />
              </button>
            </div>
          </div>

          <div
            data-vaul-no-drag
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-gutter-lg pb-gutter-xl flex flex-col gap-gutter-md"
          >
            {children}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
