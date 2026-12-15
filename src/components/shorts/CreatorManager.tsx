"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/client";
import { CloseIcon } from "@/components/ui/Icons";
import { toSafeHttpUrl } from "@/lib/security/urls";
import type { Creator } from "@/types/intent";

interface ResolvedCreatorPreview {
  channelId: string;
  title: string;
  handle: string | null;
  avatarUrl: string | null;
}

interface CreatorManagerProps {
  creators: Creator[];
  activeCycleWarning?: boolean;
  onMutated: () => Promise<void> | void;
  variant?: "desktop" | "mobile";
}

function getCreatorInitials(title: string): string {
  const parts = title.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return title.trim().slice(0, 2).toUpperCase() || "YT";
}

function formatAddedDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function CreatorManager({
  creators,
  activeCycleWarning = false,
  onMutated,
  variant = "desktop",
}: CreatorManagerProps) {
  const supabaseRef = React.useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) {
    supabaseRef.current = createClient();
  }

  const [inputValue, setInputValue] = React.useState("");
  const [isAddOpen, setIsAddOpen] = React.useState(creators.length === 0);
  const [resolving, setResolving] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [pendingToggleId, setPendingToggleId] = React.useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = React.useState<string | null>(null);
  const [removingId, setRemovingId] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<ResolvedCreatorPreview | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const activeCount = creators.filter((c) => c.is_active).length;

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setErrorMsg("Enter a YouTube channel URL, @handle, or UC... channel ID.");
      return;
    }

    setResolving(true);
    setErrorMsg(null);
    setPreview(null);

    try {
      const res = await fetch("/api/creators/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        creator?: ResolvedCreatorPreview;
        error?: string;
      };

      if (!res.ok || !data.creator) {
        setErrorMsg(data.error ?? "Could not find that YouTube channel.");
        return;
      }

      setPreview(data.creator);
    } catch {
      setErrorMsg("Network error while looking up creator. Please try again.");
    } finally {
      setResolving(false);
    }
  };

  const handleConfirmAdd = async () => {
    if (!preview || !supabaseRef.current) return;
    setSaving(true);
    setErrorMsg(null);

    try {
      const { error } = await supabaseRef.current.rpc("add_creator", {
        p_channel_id: preview.channelId,
        p_title: preview.title,
        p_handle: preview.handle,
        p_avatar_url: preview.avatarUrl,
      });

      if (error) {
        setErrorMsg(error.message);
        return;
      }

      setPreview(null);
      setInputValue("");
      setIsAddOpen(false);
      await onMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save creator.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (creator: Creator) => {
    if (!supabaseRef.current) return;
    setPendingToggleId(creator.id);
    setErrorMsg(null);

    try {
      const { error } = await supabaseRef.current.rpc("toggle_creator_active", {
        p_creator_id: creator.id,
        p_is_active: !creator.is_active,
      });

      if (error) {
        setErrorMsg(error.message);
        return;
      }
      await onMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update creator status.");
    } finally {
      setPendingToggleId(null);
    }
  };

  const handleRemove = async (creatorId: string) => {
    if (!supabaseRef.current) return;
    setRemovingId(creatorId);
    setErrorMsg(null);

    try {
      const { error } = await supabaseRef.current.rpc("remove_creator", {
        p_creator_id: creatorId,
      });

      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setConfirmRemoveId(null);
      await onMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not remove creator.");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="flex items-center justify-between gap-gutter-md">
        <div className="flex items-center gap-gutter-sm">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Allowed creators
          </span>
          <span className="font-mono text-mono-sm tabular-nums text-light-on-shorts-coral-container dark:text-dark-on-shorts-coral-container bg-light-shorts-coral-container dark:bg-dark-shorts-coral-container px-gutter-sm py-0.5 rounded-full">
            {activeCount} active
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsAddOpen((prev) => !prev);
            setPreview(null);
            setErrorMsg(null);
          }}
          className="min-h-[36px] inline-flex items-center gap-1 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-surface-container px-gutter-sm py-1 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-high transition-colors"
        >
          <span>{isAddOpen ? "Cancel" : "+ Add creator"}</span>
        </button>
      </div>

      {activeCycleWarning ? (
        <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Changes take effect on your next generated cycle; your active cycle snapshot stays locked.
        </p>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-lg border border-light-error/30 dark:border-dark-error/30 bg-light-error-container dark:bg-dark-error-container px-gutter-md py-gutter-sm font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container"
        >
          {errorMsg}
        </div>
      ) : null}

      {isAddOpen ? (
        <div className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/80 dark:bg-dark-surface-container p-gutter-md flex flex-col gap-gutter-sm">
          <form onSubmit={handleResolve} className="flex items-center gap-gutter-xs">
            <label htmlFor={`creator-input-${variant}`} className="sr-only">
              YouTube channel URL, handle, or channel ID
            </label>
            <input
              id={`creator-input-${variant}`}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="@mkbhd or youtube.com/@handle"
              className="flex-1 min-h-[42px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-warm-bg px-gutter-sm py-1.5 font-body text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:outline-none focus:ring-2 focus:ring-light-shorts-coral"
            />
            <button
              type="submit"
              disabled={resolving}
              className="min-h-[42px] px-gutter-md rounded-md bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-md hover:opacity-90 disabled:opacity-60 transition-opacity shrink-0"
            >
              {resolving ? "Finding..." : "Look up"}
            </button>
          </form>

          {preview ? (
            <div className="rounded-md border border-light-shorts-coral/35 dark:border-dark-shorts-coral/35 bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-gutter-sm flex items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm min-w-0">
                {toSafeHttpUrl(preview.avatarUrl) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={toSafeHttpUrl(preview.avatarUrl)!}
                    alt={preview.title}
                    width={36}
                    height={36}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover shrink-0 border border-light-outline-variant dark:border-dark-outline-variant"
                  />
                ) : (
                  <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-shorts-coral-container text-light-on-shorts-coral-container font-label text-label-md shrink-0">
                    {getCreatorInitials(preview.title)}
                  </span>
                )}
                <div className="flex flex-col min-w-0">
                  <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                    Add {preview.title}?
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {preview.handle ?? preview.channelId}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleConfirmAdd}
                  disabled={saving}
                  className="min-h-[36px] px-gutter-sm rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-md hover:opacity-90 disabled:opacity-60"
                >
                  {saving ? "Adding..." : "Confirm"}
                </button>
                <button
                  type="button"
                  aria-label="Discard creator preview"
                  onClick={() => setPreview(null)}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface"
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {creators.length === 0 ? (
        <div className="rounded-lg border border-dashed border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col items-center text-center gap-gutter-xs">
          <svg
            width="44"
            height="44"
            viewBox="0 0 44 44"
            fill="none"
            aria-hidden="true"
            className="text-light-shorts-coral dark:text-dark-shorts-coral mb-1"
          >
            <rect
              x="6"
              y="6"
              width="32"
              height="32"
              rx="10"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="3 3"
            />
            <circle cx="22" cy="18" r="4.5" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M14 31C15.5 27.5 18.4 25.5 22 25.5C25.6 25.5 28.5 27.5 30 31"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Add your first creator to start a cycle
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Only active creators in this list contribute uploads to your rolling 24h cycle.
          </p>
        </div>
      ) : (
        <ul
          className={
            variant === "mobile"
              ? "border-t border-b border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant max-h-[260px] overflow-y-auto"
              : "flex flex-col gap-gutter-sm max-h-[320px] overflow-y-auto pr-0.5"
          }
        >
          {creators.map((creator) => {
            const isConfirmingRemove = confirmRemoveId === creator.id;
            return (
              <li
                key={creator.id}
                className={
                  variant === "mobile"
                    ? "min-h-[58px] py-gutter-xs flex items-center justify-between gap-gutter-sm"
                    : `flex items-center justify-between gap-gutter-sm rounded-lg border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-sm ${
                        creator.is_active
                          ? "bg-light-shorts-plum-card dark:bg-dark-surface-container"
                          : "bg-light-surface-container-low dark:bg-dark-surface-container opacity-80"
                      }`
                }
              >
                <div className="flex items-center gap-gutter-sm min-w-0">
                  {toSafeHttpUrl(creator.avatar_url) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={toSafeHttpUrl(creator.avatar_url)!}
                      alt={creator.title}
                      width={32}
                      height={32}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full object-cover shrink-0 border border-light-outline-variant dark:border-dark-outline-variant"
                    />
                  ) : (
                    <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-light-shorts-coral-container text-light-on-shorts-coral-container dark:bg-dark-shorts-coral-container dark:text-dark-on-shorts-coral-container font-label text-label-md shrink-0">
                      {getCreatorInitials(creator.title)}
                    </span>
                  )}

                  <div className="flex flex-col min-w-0">
                    <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
                      {creator.title}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {creator.handle ? `${creator.handle} · ` : ""}Added{" "}
                      {formatAddedDate(creator.added_at)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-gutter-xs shrink-0">
                  {isConfirmingRemove ? (
                    <>
                      <button
                        type="button"
                        disabled={removingId === creator.id}
                        onClick={() => handleRemove(creator.id)}
                        className="min-h-[32px] px-2.5 rounded-full bg-light-error text-light-on-error dark:bg-dark-error dark:text-dark-on-error font-label text-label-sm"
                      >
                        {removingId === creator.id ? "..." : "Remove"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(null)}
                        className="min-h-[32px] px-2 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant font-label text-label-sm"
                      >
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={creator.is_active}
                        aria-label={`Toggle ${creator.title}`}
                        disabled={pendingToggleId === creator.id}
                        onClick={() => handleToggle(creator)}
                        className={`w-10 h-6 rounded-full p-0.5 flex items-center transition-colors duration-state-change ${
                          creator.is_active
                            ? "bg-light-shorts-coral dark:bg-dark-shorts-coral justify-end"
                            : "bg-light-surface-container-high dark:bg-dark-surface-container-highest justify-start"
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-light-shorts-plum-card shadow-sm" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${creator.title}`}
                        onClick={() => setConfirmRemoveId(creator.id)}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error transition-colors"
                      >
                        <CloseIcon size={15} />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
