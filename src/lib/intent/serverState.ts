import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { IntentState } from "@/types/intent";

export interface ServerIntentContext {
  state: IntentState;
  userId: string;
  userEmail: string | null;
  userName: string | null;
}

/**
 * Loads the authenticated user's authoritative Intent state from Supabase.
 * Redirects unauthenticated visitors to `/login`.
 */
export async function getServerIntentState(): Promise<ServerIntentContext> {
  const supabase = await createClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const claims = claimsData?.claims ?? null;

  if (claimsError || !claims?.sub) {
    redirect("/login");
  }

  const { data, error } = await supabase.rpc("get_intent_state");
  if (error || !data) {
    throw new Error(error?.message ?? "Failed to load Intent state from server");
  }

  const state = data as IntentState;
  const emailFromClaims =
    typeof claims.email === "string" ? claims.email : state.profile?.email ?? null;
  const displayName: string | null =
    state.profile?.display_name ??
    (emailFromClaims ? (emailFromClaims.split("@")[0] ?? null) : null);

  return {
    state,
    userId: claims.sub,
    userEmail: emailFromClaims ?? null,
    userName: displayName,
  };
}
