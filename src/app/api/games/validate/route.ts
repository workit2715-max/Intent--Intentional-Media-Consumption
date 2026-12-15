import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sanitizeDatabaseErrorMessage } from "@/lib/security/errors";
import { UnsafeUrlError } from "@/lib/security/ssrf";
import { validateDailyGameUrl } from "@/lib/games/validate";
import type { IntentState } from "@/types/intent";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const userId = claimsData?.claims?.sub;

    if (claimsError || !userId) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as {
      url?: unknown;
      title?: unknown;
      slotIndex?: unknown;
    } | null;

    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    const customTitle = typeof body?.title === "string" ? body.title.trim() : null;
    const slotIndex = Number(body?.slotIndex);

    if (!rawUrl) {
      return NextResponse.json({ error: "Paste a game URL or pick a preset." }, { status: 400 });
    }
    if (slotIndex !== 1 && slotIndex !== 2) {
      return NextResponse.json({ error: "Slot must be 1 or 2." }, { status: 400 });
    }

    const { data: rawState, error: stateError } = await supabase.rpc("get_intent_state");
    if (stateError || !rawState) {
      return NextResponse.json(
        { error: sanitizeDatabaseErrorMessage(stateError, "Could not inspect game selection window.") },
        { status: 500 }
      );
    }

    const state = rawState as IntentState;
    if (!state.games.window_open) {
      return NextResponse.json(
        {
          error: `Daily game selection window closed at 10:00 AM (${state.profile.timezone}).`,
        },
        { status: 409 }
      );
    }

    const validated = await validateDailyGameUrl(rawUrl, customTitle);
    if (validated.launchMode === "unsupported") {
      return NextResponse.json(
        { error: validated.unsupportedReason ?? "Unsupported game URL." },
        { status: 422 }
      );
    }

    const { data: savedRow, error: rpcError } = await supabase.rpc("upsert_daily_game", {
      p_slot_index: slotIndex,
      p_provider: validated.provider,
      p_title: validated.title,
      p_url: validated.url,
      p_embed_url: validated.embedUrl,
      p_launch_mode: validated.launchMode,
      p_unsupported_reason: null,
    });

    if (rpcError) {
      return NextResponse.json(
        { error: sanitizeDatabaseErrorMessage(rpcError, "Could not save daily game selection.") },
        { status: 400 }
      );
    }

    return NextResponse.json({ selection: savedRow, validation: validated });
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Unexpected error validating game URL." },
      { status: 500 }
    );
  }
}
