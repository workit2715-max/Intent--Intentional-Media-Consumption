import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { LazyMotion, domAnimation } from "framer-motion";
import {
  buildOAuthCallbackUrl,
  mapAuthErrorCodeToMessage,
  sanitizeNextPath,
} from "@/lib/auth/redirects";

const mockSignInWithOAuth = vi.fn();
const mockSignInWithOtp = vi.fn();
const mockExchangeCodeForSession = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useSearchParams: () => mockSearchParams,
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({
    resolvedTheme: "light",
    setTheme: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signInWithOAuth: mockSignInWithOAuth,
      signInWithOtp: mockSignInWithOtp,
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: mockExchangeCodeForSession,
    },
  }),
}));

import LoginPage from "@/app/login/page";
import { GET as authCallbackGet } from "@/app/auth/callback/route";

function renderLogin() {
  return render(
    <LazyMotion features={domAnimation}>
      <LoginPage />
    </LazyMotion>
  );
}

describe("auth redirect & error helpers", () => {
  it("sanitizes next paths and rejects open redirects", () => {
    expect(sanitizeNextPath(null)).toBe("/");
    expect(sanitizeNextPath("")).toBe("/");
    expect(sanitizeNextPath("/shorts?tab=active#top")).toBe("/shorts?tab=active#top");
    expect(sanitizeNextPath("//evil.com")).toBe("/");
    expect(sanitizeNextPath("https://evil.com/phish")).toBe("/");
    expect(sanitizeNextPath("/\\evil.com")).toBe("/");
    expect(sanitizeNextPath("/javascript:alert(1)")).toBe("/");
    expect(sanitizeNextPath("/\u0007control")).toBe("/");
  });

  it("builds same-origin callback URLs safely", () => {
    expect(buildOAuthCallbackUrl("https://intent.example", "/")).toBe(
      "https://intent.example/auth/callback"
    );
    expect(buildOAuthCallbackUrl("https://intent.example", "/games")).toBe(
      "https://intent.example/auth/callback?next=%2Fgames"
    );
    expect(buildOAuthCallbackUrl("https://intent.example", "//evil.com")).toBe(
      "https://intent.example/auth/callback"
    );
  });

  it("maps OAuth & callback error codes to user-friendly messages", () => {
    expect(mapAuthErrorCodeToMessage(null)).toBeNull();
    expect(mapAuthErrorCodeToMessage("oauth_denied")).toContain("cancelled");
    expect(mapAuthErrorCodeToMessage("oauth_provider_error")).toContain("Google could not");
    expect(mapAuthErrorCodeToMessage("missing_code")).toContain("couldn't finish");
    expect(mapAuthErrorCodeToMessage("auth_callback_failed")).toContain("couldn't finish");
  });
});

describe("GET /auth/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects with oauth_denied when provider returns access_denied and preserves safe next", async () => {
    const req = new NextRequest(
      "https://intent.example/auth/callback?error=access_denied&next=/games"
    );
    const res = await authCallbackGet(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://intent.example/login?error=oauth_denied&next=%2Fgames"
    );
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("redirects with oauth_provider_error for provider errors", async () => {
    const req = new NextRequest(
      "https://intent.example/auth/callback?error=server_error"
    );
    const res = await authCallbackGet(req);
    expect(res.headers.get("location")).toBe(
      "https://intent.example/login?error=oauth_provider_error"
    );
  });

  it("redirects with missing_code when authorization code is absent", async () => {
    const req = new NextRequest("https://intent.example/auth/callback");
    const res = await authCallbackGet(req);
    expect(res.headers.get("location")).toBe(
      "https://intent.example/login?error=missing_code"
    );
  });

  it("exchanges code and honors safe same-origin next", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({ error: null });
    const req = new NextRequest(
      "https://intent.example/auth/callback?code=pkce_code_123&next=/videos"
    );
    const res = await authCallbackGet(req);
    expect(mockExchangeCodeForSession).toHaveBeenCalledWith("pkce_code_123");
    expect(res.headers.get("location")).toBe("https://intent.example/videos");
  });

  it("rejects open redirect next paths on success and falls back to /", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({ error: null });
    const req = new NextRequest(
      "https://intent.example/auth/callback?code=pkce_code_123&next=//evil.com"
    );
    const res = await authCallbackGet(req);
    expect(res.headers.get("location")).toBe("https://intent.example/");
  });

  it("redirects with auth_callback_failed when exchangeCodeForSession errors", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({
      error: { message: "PKCE verifier mismatch" },
    });
    const req = new NextRequest(
      "https://intent.example/auth/callback?code=bad_code&next=/shorts"
    );
    const res = await authCallbackGet(req);
    expect(res.headers.get("location")).toBe(
      "https://intent.example/login?error=auth_callback_failed&next=%2Fshorts"
    );
  });
});

describe("LoginPage (Google primary + hidden email link fallback)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
  });

  it("renders Google primary CTA with prompt headline and hides email form initially", () => {
    renderLogin();

    expect(screen.getByText("Sign in to your account")).toBeInTheDocument();
    const googleBtn = screen.getByRole("button", { name: /Continue with Google/i });
    expect(googleBtn).toBeEnabled();
    expect(googleBtn.querySelector("svg")).not.toBeNull();

    expect(screen.getByRole("button", { name: /Use an email link instead/i })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.queryByLabelText(/Email address/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Send magic link/i })).toBeNull();
  });

  it("calls signInWithOAuth with prompt=select_account and safe redirectTo, preventing double-clicks", async () => {
    mockSearchParams = new URLSearchParams("next=/videos");
    let resolveOAuth!: (val: { error: null }) => void;
    mockSignInWithOAuth.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveOAuth = resolve;
        })
    );

    renderLogin();
    const googleBtn = screen.getByRole("button", { name: /Continue with Google/i });

    fireEvent.click(googleBtn);
    fireEvent.click(googleBtn);

    expect(mockSignInWithOAuth).toHaveBeenCalledTimes(1);
    expect(mockSignInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=%2Fvideos`,
        queryParams: {
          prompt: "select_account",
        },
      },
    });
    expect(googleBtn).toBeDisabled();
    expect(googleBtn).toHaveAttribute("aria-busy", "true");
    expect(googleBtn).toHaveTextContent("Continue with Google");

    resolveOAuth({ error: null });
  });

  it("renders friendly error message from query string or OAuth failure", async () => {
    mockSearchParams = new URLSearchParams("error=oauth_denied");
    renderLogin();
    expect(screen.getByRole("alert")).toHaveTextContent(/cancelled/i);
  });

  it("re-enables Google button and shows error if signInWithOAuth returns an error", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockSignInWithOAuth.mockResolvedValueOnce({
      error: { message: "Provider disabled" },
    });

    renderLogin();
    const googleBtn = screen.getByRole("button", { name: /Continue with Google/i });
    fireEvent.click(googleBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Google could not complete sign-in/i);
    });
    expect(googleBtn).toBeEnabled();
    errSpy.mockRestore();
  });

  it("opens magic-link fallback form and calls signInWithOtp when toggled", async () => {
    mockSearchParams = new URLSearchParams("next=//evil.com");
    mockSignInWithOtp.mockResolvedValueOnce({ error: null });

    renderLogin();
    const toggleBtn = screen.getByRole("button", { name: /Use an email link instead/i });
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");

    const emailInput = screen.getByLabelText(/Email address/i);
    fireEvent.change(emailInput, { target: { value: "tester@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send magic link/i }));

    await waitFor(() => {
      expect(mockSignInWithOtp).toHaveBeenCalledWith({
        email: "tester@example.com",
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      expect(screen.getByText(/Check your inbox/i)).toBeInTheDocument();
    });
  });
});
