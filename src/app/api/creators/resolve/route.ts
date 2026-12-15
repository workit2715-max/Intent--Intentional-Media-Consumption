import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CreatorResolutionError, resolveYoutubeCreator } from "@/lib/youtube/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const userId = claimsData?.claims?.sub;

    if (claimsError || !userId) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as { input?: unknown } | null;
    const rawInput = typeof body?.input === "string" ? body.input : "";

    const resolved = await resolveYoutubeCreator(rawInput);

    // Check whether this user already added the resolved creator
    const { data: existing } = await supabase
      .from("creators")
      .select("id")
      .eq("user_id", userId)
      .eq("channel_id", resolved.channelId)
      .maybeSingle();

    if (existing) {
      return NextResponse.json(
        {
          error: `${resolved.title} is already in your Allowed Creators list.`,
          code: "DUPLICATE_CREATOR",
        },
        { status: 409 }
      );
    }

    return NextResponse.json({ creator: resolved });
  } catch (err) {
    if (err instanceof CreatorResolutionError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { error: "Unexpected error while resolving YouTube creator." },
      { status: 500 }
    );
  }
}
