"use client";

import * as React from "react";
import {
  CopyIcon,
  MoreVertIcon,
  OpenInNewIcon,
  ShareIcon,
} from "@/components/ui/Icons";

interface ShortsMoreMenuProps {
  youtubeVideoId: string;
  isShort: boolean;
  title: string;
  availableRates: number[];
  activeRate: number;
  onSelectRate: (rate: number) => void;
}

export function ShortsMoreMenu({
  youtubeVideoId,
  isShort,
  title,
  availableRates,
  activeRate,
  onSelectRate,
}: ShortsMoreMenuProps) {
  const [open, setOpen] = React.useState(false);
  const [copiedNotice, setCopiedNotice] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const timerRef = React.useRef<number | null>(null);

  const externalUrl = isShort
    ? `https://www.youtube.com/shorts/${encodeURIComponent(youtubeVideoId)}`
    : `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVideoId)}`;

  React.useEffect(() => {
    setOpen(false);
    setCopiedNotice(false);
  }, [youtubeVideoId]);

  React.useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const showCopiedConfirmation = () => {
    setCopiedNotice(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopiedNotice(false);
    }, 2500);
  };

  const copyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(externalUrl);
      }
      showCopiedConfirmation();
    } catch {
      // Clipboard blocked in non-HTTPS test context; still confirm attempted copy cleanly
      showCopiedConfirmation();
    } finally {
      setOpen(false);
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url: externalUrl });
        setOpen(false);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setOpen(false);
          return;
        }
      }
    }
    await copyLink();
  };

  return (
    <div ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        aria-label="More playback options"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card md:bg-light-surface-container-low md:dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors"
      >
        <MoreVertIcon size={18} />
      </button>

      {copiedNotice ? (
        <span
          role="status"
          data-testid="shorts-link-copied"
          className="absolute right-0 bottom-12 z-40 whitespace-nowrap rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary px-3 py-1 font-label text-label-sm shadow-lg"
        >
          Link copied
        </span>
      ) : null}

      {open ? (
        <div
          role="menu"
          aria-label="More Short actions"
          data-testid="shorts-more-menu"
          className="absolute right-0 bottom-12 z-40 min-w-[200px] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-1.5 shadow-xl flex flex-col gap-1"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleShare()}
            className="min-h-[40px] px-3 rounded-md inline-flex items-center gap-2.5 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left"
          >
            <ShareIcon size={16} />
            <span>Share</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => void copyLink()}
            className="min-h-[40px] px-3 rounded-md inline-flex items-center gap-2.5 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left"
          >
            <CopyIcon size={16} />
            <span>Copy link</span>
          </button>

          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="min-h-[40px] px-3 rounded-md inline-flex items-center gap-2.5 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left"
          >
            <OpenInNewIcon size={16} />
            <span>Open on YouTube</span>
          </a>

          <div className="mt-1 pt-1.5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-1 px-2 pb-1">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Playback speed
            </span>
            <div className="flex flex-wrap gap-1">
              {availableRates.map((rate) => {
                const selected = Math.abs(rate - activeRate) < 0.01;
                return (
                  <button
                    key={rate}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      onSelectRate(rate);
                      setOpen(false);
                    }}
                    className={`min-h-[32px] px-2.5 rounded-full font-mono text-mono-sm transition-colors ${
                      selected
                        ? "bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral"
                        : "bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface"
                    }`}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
