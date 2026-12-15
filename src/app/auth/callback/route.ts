import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/auth/redirects";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const oauthErrorDesc = searchParams.get("error_description");
  const safeNext = sanitizeNextPath(searchParams.get("next"));

  const buildLoginRedirect = (errorCode: string) => {
    const dest = new URL("/login", origin);
    dest.searchParams.set("error", errorCode);
    if (safeNext !== "/") {
      dest.searchParams.set("next", safeNext);
    }
    return NextResponse.redirect(dest);
  };

  if (oauthError) {
    console.warn("[auth/callback] OAuth provider returned error:", {
      error: oauthError,
      description: oauthErrorDesc,
    });
    return buildLoginRedirect(
      oauthError === "access_denied" ? "oauth_denied" : "oauth_provider_error"
    );
  }

  if (!code) {
    console.warn("[auth/callback] Missing authorization code on callback.");
    return buildLoginRedirect("missing_code");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (!error) {
    return NextResponse.redirect(`${origin}${safeNext}`);
  }

  console.warn("[auth/callback] exchangeCodeForSession failed:", error.message);
  return buildLoginRedirect("auth_callback_failed");
}
