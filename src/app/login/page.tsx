"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { m } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import {
  buildOAuthCallbackUrl,
  mapAuthErrorCodeToMessage,
  sanitizeNextPath,
} from "@/lib/auth/redirects";
import { PageContainer } from "@/components/layout/PageContainer";
import {
  ArrowForwardIcon,
  GoogleLogoIcon,
  IntentBrandMark,
} from "@/components/ui/Icons";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { surfaceEnterTransition } from "@/components/providers/MotionProvider";

function LoginContent() {
  const searchParams = useSearchParams();
  const safeNext = sanitizeNextPath(searchParams.get("next"));
  const urlErrorCode = searchParams.get("error");
  const urlErrorMessage = mapAuthErrorCodeToMessage(urlErrorCode);

  const [oauthPending, setOauthPending] = React.useState(false);
  const [showEmailFallback, setShowEmailFallback] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [magicStatus, setMagicStatus] = React.useState<"idle" | "sending" | "sent">("idle");
  const [clientErrorMessage, setClientErrorMessage] = React.useState<string | null>(null);

  const displayError = clientErrorMessage ?? urlErrorMessage;

  const handleGoogleSignIn = async () => {
    if (oauthPending) return;
    setOauthPending(true);
    setClientErrorMessage(null);

    try {
      const supabase = createClient();
      const redirectTo = buildOAuthCallbackUrl(window.location.origin, safeNext);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (error) {
        console.error("[auth/login] Google OAuth start failed:", error);
        setClientErrorMessage(
          "Google could not complete sign-in right now. Please try again or use an email link instead."
        );
        setOauthPending(false);
      }
    } catch (err) {
      console.error("[auth/login] Unexpected error starting Google OAuth:", err);
      setClientErrorMessage(
        "We couldn't reach Google sign-in. Check your connection and try again, or use an email link instead."
      );
      setOauthPending(false);
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || magicStatus === "sending") return;

    setMagicStatus("sending");
    setClientErrorMessage(null);

    try {
      const supabase = createClient();
      const emailRedirectTo = buildOAuthCallbackUrl(window.location.origin, safeNext);
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: {
          emailRedirectTo,
        },
      });
      if (error) {
        console.error("[auth/login] Magic link request failed:", error);
        setClientErrorMessage("Could not send your sign-in link right now. Please try again.");
        setMagicStatus("idle");
        return;
      }
      setMagicStatus("sent");
    } catch (err) {
      console.error("[auth/login] Unexpected magic link error:", err);
      setClientErrorMessage("Could not send your sign-in link right now. Please try again.");
      setMagicStatus("idle");
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-light-background text-light-on-background dark:bg-dark-background dark:text-dark-on-background transition-colors duration-surface-enter ease-surface-enter">
      <header className="border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface/85 dark:bg-dark-surface/85 backdrop-blur-md">
        <PageContainer className="h-16 px-gutter-md flex items-center justify-between">
          <div className="inline-flex items-center gap-gutter-sm text-light-on-surface dark:text-dark-on-surface">
            <IntentBrandMark size={24} />
            <span className="font-title text-title-lg tracking-tight">Intent</span>
          </div>
          <ThemeToggle size="desktop" section="dashboard" />
        </PageContainer>
      </header>

      <main className="flex-1 flex items-center justify-center px-gutter-md md:px-gutter-lg py-gutter-xl md:py-section">
        <m.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={surfaceEnterTransition}
          className="w-full max-w-[420px] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-lg"
        >
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Account sync
            </span>
            <h1 className="font-display text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Sign in to Intent
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
              Your Shorts cycles, daily video windows, and game attempts stay enforced and synced across every device.
            </p>
          </div>

          {displayError ? (
            <div
              role="alert"
              className="rounded-lg border border-light-error/30 dark:border-dark-error/30 bg-light-error-container dark:bg-dark-error-container px-gutter-md py-gutter-sm font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container"
            >
              {displayError}
            </div>
          ) : null}

          <div className="flex flex-col gap-gutter-md">
            <p className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-center">
              Sign in to your account
            </p>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={oauthPending}
              aria-busy={oauthPending}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90 disabled:opacity-65 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
            >
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white shrink-0">
                <GoogleLogoIcon size={18} />
              </span>
              <span>Continue with Google</span>
            </button>

            <div className="flex justify-center pt-gutter-xs">
              <button
                type="button"
                aria-expanded={showEmailFallback}
                onClick={() => {
                  setShowEmailFallback((open) => !open);
                  setClientErrorMessage(null);
                }}
                className="min-h-[40px] px-gutter-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary rounded-sm"
              >
                Use an email link instead
              </button>
            </div>
          </div>

          {showEmailFallback ? (
            <div className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant">
              {magicStatus === "sent" ? (
                <div
                  role="status"
                  className="rounded-lg border border-light-games/30 dark:border-dark-games/30 bg-light-games-container dark:bg-dark-games-container p-gutter-md flex flex-col gap-gutter-xs"
                >
                  <p className="font-title text-title-md text-light-on-games-container dark:text-dark-on-games-container">
                    Check your inbox
                  </p>
                  <p className="font-body text-body-sm text-light-on-games-container dark:text-dark-on-games-container">
                    We sent a sign-in magic link to{" "}
                    <span className="font-mono break-all">{email.trim()}</span>. Open it on this device to continue.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMagicStatus("idle")}
                    className="mt-gutter-xs self-start font-label text-label-md underline text-light-on-games-container dark:text-dark-on-games-container"
                  >
                    Use another email
                  </button>
                </div>
              ) : (
                <form onSubmit={handleMagicLink} className="flex flex-col gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <label
                      htmlFor="login-email"
                      className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                    >
                      Email address
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full min-h-[44px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:outline-none focus:ring-2 focus:ring-light-primary/20 dark:focus:ring-dark-primary/20"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={magicStatus === "sending"}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface px-gutter-lg py-gutter-sm font-label text-label-md transition-colors duration-state-change ease-state-change hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
                  >
                    <span>{magicStatus === "sending" ? "Sending magic link..." : "Send magic link"}</span>
                    <ArrowForwardIcon size={16} />
                  </button>
                </form>
              )}
            </div>
          ) : null}
        </m.section>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-dvh bg-light-background dark:bg-dark-background" aria-hidden="true" />
      }
    >
      <LoginContent />
    </React.Suspense>
  );
}
