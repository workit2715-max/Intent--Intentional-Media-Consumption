"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/client";
import { ServerClock } from "@/lib/clock";
import type { IntentState } from "@/types/intent";

const REALTIME_TABLES = [
  "profiles",
  "creators",
  "cycles",
  "daily_video_selections",
  "daily_game_selections",
  "game_sessions",
  "game_attempts",
] as const;

export function useIntentState(initialState: IntentState) {
  const [state, setState] = React.useState<IntentState>(initialState);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [syncError, setSyncError] = React.useState<string | null>(null);
  const clockRef = React.useRef<ServerClock>(
    new ServerClock(Date.parse(initialState.server_now))
  );
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshSeqRef = React.useRef(0);
  const supabaseRef = React.useRef<ReturnType<typeof createClient> | null>(null);

  if (!supabaseRef.current) {
    supabaseRef.current = createClient();
  }

  const refreshWithResult = React.useCallback(async (): Promise<IntentState | null> => {
    const supabase = supabaseRef.current;
    if (!supabase) return null;

    const seq = ++refreshSeqRef.current;
    setIsRefreshing(true);
    try {
      const { data, error } = await supabase.rpc("get_intent_state");
      if (seq !== refreshSeqRef.current) return null;
      if (error) {
        setSyncError(error.message);
        return null;
      }
      if (data && typeof data === "object" && "profile" in data && "server_now" in data) {
        const nextState = data as IntentState;
        clockRef.current.setServerNow(Date.parse(nextState.server_now));
        setState(nextState);
        setSyncError(null);
        return nextState;
      }
      return null;
    } catch (err) {
      if (seq !== refreshSeqRef.current) return null;
      setSyncError(err instanceof Error ? err.message : "Failed to sync state");
      return null;
    } finally {
      if (seq === refreshSeqRef.current) {
        setIsRefreshing(false);
      }
    }
  }, []);

  const refresh = React.useCallback(async (): Promise<void> => {
    await refreshWithResult();
  }, [refreshWithResult]);

  const scheduleRefresh = React.useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      void refresh();
    }, 150);
  }, [refresh]);

  React.useEffect(() => {
    const supabase = supabaseRef.current;
    if (!supabase) return;

    void clockRef.current.sync().catch(() => undefined);

    const channel = supabase.channel(`intent-user-${initialState.profile.id}`);
    for (const table of REALTIME_TABLES) {
      const filterCol = table === "profiles" ? "id" : "user_id";
      channel.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table,
          filter: `${filterCol}=eq.${initialState.profile.id}`,
        },
        () => {
          scheduleRefresh();
        }
      );
    }

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        // Authoritative resync after reconnect
        scheduleRefresh();
      }
    });

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    const onFocus = () => {
      void refresh();
    };
    const onOnline = () => {
      void refresh();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      void supabase.removeChannel(channel);
    };
  }, [initialState.profile.id, refresh, scheduleRefresh]);

  return {
    state,
    setState,
    clock: clockRef.current,
    isRefreshing,
    syncError,
    refresh,
    refreshWithResult,
  };
}
