import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sanitizeDatabaseErrorMessage } from "@/lib/security/errors";
import { UnsafeUrlError } from "@/lib/security/ssrf";
import { validateDailyVideoUrl } from "@/lib/videos/validate";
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
      slotIndex?: unknown;
      save?: unknown;
    } | null;

    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    const slotIndex = Number(body?.slotIndex);
    const shouldSave = body?.save !== false;

    if (!rawUrl) {
      return NextResponse.json({ error: "Paste a video URL first." }, { status: 400 });
    }

    if (shouldSave && slotIndex !== 1 && slotIndex !== 2) {
      return NextResponse.json({ error: "Slot must be 1 or 2." }, { status: 400 });
    }

    // Check authoritative selection window state first
    const { data: rawState, error: stateError } = await supabase.rpc("get_intent_state");
    if (stateError || !rawState) {
      return NextResponse.json(
        { error: sanitizeDatabaseErrorMessage(stateError, "Could not inspect selection window.") },
        { status: 500 }
      );
    }

    const state = rawState as IntentState;
    if (shouldSave && !state.videos.window_open) {
      return NextResponse.json(
        {
          error: `Daily video selection window closed at 08:00 AM (${state.profile.timezone}).`,
        },
        { status: 409 }
      );
    }

    const validated = await validateDailyVideoUrl(rawUrl);

    if (!validated.isEmbeddable || !validated.embedUrl) {
      return NextResponse.json(
        {
          error:
            validated.unsupportedReason ??
            "This provider or video URL does not support embedded playback inside Intent.",
          validation: validated,
        },
        { status: 422 }
      );
    }

    if (!shouldSave) {
      return NextResponse.json({ validation: validated });
    }

    const { data: savedRow, error: rpcError } = await supabase.rpc("upsert_daily_video", {
      p_slot_index: slotIndex,
      p_url: validated.url,
      p_embed_url: validated.embedUrl,
      p_provider: validated.provider,
      p_title: validated.title,
      p_thumbnail_url: validated.thumbnailUrl,
      p_duration_seconds: validated.durationSeconds,
      p_is_embeddable: true,
      p_unsupported_reason: null,
    });

    if (rpcError) {
      return NextResponse.json(
        { error: sanitizeDatabaseErrorMessage(rpcError, "Could not save daily video selection.") },
        { status: 400 }
      );
    }

    return NextResponse.json({ selection: savedRow, validation: validated });
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Unexpected error validating video URL." },
      { status: 500 }
    );
  }
}
