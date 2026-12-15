import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const E2E_USER_EMAIL = "intent-e2e@intent-test.local";
export const EXPECTED_TEST_REF = "cnvwbptmznbspwfqcldb";
export const PROD_REF_GUARD = "pgtapnkwadxaysjnnpzh";
export const STORAGE_STATE_PATH = path.resolve(process.cwd(), "playwright/.auth/user.json");

export interface TestSupabaseConfig {
  projectRef: string;
  supabaseUrl: string;
  publishableKey: string;
  serviceRoleKey: string;
}

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing ${filePath}. Create it with TEST_SUPABASE_* keys for Intent_test.`);
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function getTestSupabaseConfig(): TestSupabaseConfig {
  const envPath = path.resolve(process.cwd(), ".env.test.local");
  const env = parseEnvFile(envPath);

  const projectRef = env.TEST_SUPABASE_PROJECT_REF ?? "";
  const rawUrl = env.TEST_SUPABASE_URL ?? "";
  const publishableKey = env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
  const serviceRoleKey = env.TEST_SUPABASE_SERVICE_ROLE_KEY ?? "";

  if (!projectRef || !rawUrl || !publishableKey || !serviceRoleKey) {
    throw new Error("Incomplete .env.test.local configuration.");
  }

  const normalizedUrl = new URL(rawUrl).origin;

  const isProdTarget =
    normalizedUrl.includes(PROD_REF_GUARD) || String(projectRef) === PROD_REF_GUARD;
  if (
    isProdTarget ||
    projectRef !== EXPECTED_TEST_REF ||
    !normalizedUrl.includes(EXPECTED_TEST_REF)
  ) {
    throw new Error(
      `SAFETY ABORT: Test config must target Intent_test (${EXPECTED_TEST_REF}), never production (${PROD_REF_GUARD}).`
    );
  }

  return {
    projectRef,
    supabaseUrl: normalizedUrl,
    publishableKey,
    serviceRoleKey,
  };
}

export function createTestAdminClient(): SupabaseClient {
  const cfg = getTestSupabaseConfig();
  return createClient(cfg.supabaseUrl, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function ensureSeededE2EUser(): Promise<{ userId: string; email: string }> {
  const admin = createTestAdminClient();
  const { data: listed, error: listErr } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 100,
  });
  if (listErr) throw listErr;

  const existing = listed.users.find((u) => u.email === E2E_USER_EMAIL);
  if (existing) {
    return { userId: existing.id, email: E2E_USER_EMAIL };
  }

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: E2E_USER_EMAIL,
    email_confirm: true,
    user_metadata: { role: "e2e_test_user" },
  });
  if (createErr || !created.user) {
    throw createErr ?? new Error("Failed to create seeded E2E test user");
  }

  return { userId: created.user.id, email: E2E_USER_EMAIL };
}

export async function resetUserTestState(userId: string): Promise<void> {
  const admin = createTestAdminClient();
  await admin.from("cycle_items").delete().eq("user_id", userId);
  await admin.from("cycles").delete().eq("user_id", userId);
  await admin.from("content_items").delete().eq("user_id", userId);
  await admin.from("creators").delete().eq("user_id", userId);
  await admin.from("game_sessions").delete().eq("user_id", userId);
  await admin.from("game_attempts").delete().eq("user_id", userId);
  await admin.from("daily_game_selections").delete().eq("user_id", userId);
  await admin.from("daily_video_selections").delete().eq("user_id", userId);
  await admin.from("consumption_events").delete().eq("user_id", userId);
  await admin
    .from("profiles")
    .upsert({
      id: userId,
      timezone: "Asia/Kolkata",
      cycle_limit: 10,
      cooldown_hours: 3,
      feed_mode: "shorts_only",
      autoplay_next_short: true,
      playback_speed: 1,
      alarm_enabled: true,
      alarm_volume: 80,
    });
}
