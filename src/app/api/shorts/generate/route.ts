import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sanitizeDatabaseErrorMessage } from "@/lib/security/errors";
import {
  CreatorResolutionError,
  fetchRolling24hUploadsForCreators,
  type FetchedUploadCandidate,
  type SharedChannelUploadsCacheAdapter,
} from "@/lib/youtube/server";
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

    const body = (await request.json().catch(() => ({}))) as {
      idempotencyKey?: unknown;
    };
    const idempotencyKey =
      typeof body?.idempotencyKey === "string" && body.idempotencyKey.trim().length > 0
        ? body.idempotencyKey.trim().slice(0, 128)
        : null;

    // 1. Validate current authoritative state before hitting YouTube API
    const { data: rawState, error: stateError } = await supabase.rpc("get_intent_state");
    if (stateError || !rawState) {
      return NextResponse.json(
        { error: sanitizeDatabaseErrorMessage(stateError, "Could not inspect current cycle state.") },
        { status: 500 }
      );
    }

    const state = rawState as IntentState;
    if (state.shorts.state === "ACTIVE") {
      return NextResponse.json(
        { error: "An active cycle is already in progress. Finish it before generating another." },
        { status: 409 }
      );
    }

    if (state.shorts.state === "COOLDOWN") {
      return NextResponse.json(
        {
          error: `Cooldown is still active until ${state.shorts.latest_completed_cycle?.cooldown_until ?? "expiry"}.`,
        },
        { status: 409 }
      );
    }

    const activeChannelIds = state.shorts.creators
      .filter((c) => c.is_active)
      .map((c) => c.channel_id);

    if (activeChannelIds.length === 0) {
      return NextResponse.json(
        { error: "Add at least one active creator before generating a cycle." },
        { status: 400 }
      );
    }

    // 2. Fetch ALL rolling 24h uploads via shared 10-minute raw YouTube cache (zero per-user state)
    const sharedCache: SharedChannelUploadsCacheAdapter = {
      getCached: async (channelIds) => {
        const result = new Map<string, FetchedUploadCandidate[]>();
        const { data, error } = await supabase.rpc("get_cached_channel_uploads", {
          p_channel_ids: channelIds,
          p_max_age_seconds: 600,
        });
        if (error || !Array.isArray(data)) return result;
        for (const row of data as Array<{ channel_id?: string; items?: unknown }>) {
          if (typeof row.channel_id === "string" && Array.isArray(row.items)) {
            result.set(row.channel_id, row.items as FetchedUploadCandidate[]);
          }
        }
        return result;
      },
      setCached: async (channelId, items) => {
        await supabase.rpc("set_cached_channel_uploads", {
          p_channel_id: channelId,
          p_items: items,
        });
      },
    };

    const serverNowMs = Date.parse(state.server_now);
    const windowStartIso = new Date(serverNowMs - 24 * 3600 * 1000).toISOString();
    const fetchedItems = await fetchRolling24hUploadsForCreators({
      channelIds: activeChannelIds,
      windowStartIso,
      sharedCache,
    });

    // 3. Create immutable cycle snapshot atomically inside Postgres RPC
    const { data: result, error: rpcError } = await supabase.rpc("generate_shorts_cycle", {
      p_items: fetchedItems,
      p_idempotency_key: idempotencyKey,
    });

    if (rpcError) {
      return NextResponse.json(
        { error: sanitizeDatabaseErrorMessage(rpcError, "Could not start Shorts cycle.") },
        { status: 400 }
      );
    }

    return NextResponse.json({ result });
  } catch (err) {
    if (err instanceof CreatorResolutionError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { error: "Failed to generate cycle. Please try again." },
      { status: 500 }
    );
  }
}
