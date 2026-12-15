# Intent — Production Deployment Guide

## Build & Region Configuration
- **Framework**: Next.js (App Router, `15.5.x`)
- **Build Command**: `npm run build`
- **Install Command**: `npm ci`
- **Function Region**: `sin1` (Singapore, co-located near Supabase project `Intent` in `ap-southeast-1`), pinned via [`vercel.json`](./vercel.json).
- **Important**: `YOUTUBE_API_KEY` is read strictly in server-only modules (`src/lib/videos/validate.ts` and `src/lib/youtube/server.ts`) and never exposed to client bundles.

---

## Required Environment Variables

Configure these in **Vercel Project Settings → Environment Variables** (`Production` + `Preview` if desired; never set `Intent_test` values in Production):

| Variable | Visibility | Scope | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | **Public** | Client + Server | Supabase project URL for `Intent` (`https://pgtapnkwadxaysjnnpzh.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | **Public** | Client + Server | Supabase `Intent` publishable / anon key (safe for browser; RLS + `SECURITY DEFINER` RPCs enforce all rules) |
| `YOUTUBE_API_KEY` | **Secret** | Server only | Google Cloud YouTube Data API v3 key (never prefix with `NEXT_PUBLIC_`) |

> Note: Intent does **not** require `SUPABASE_SERVICE_ROLE_KEY` in the deployed Next.js app. User sessions and `SECURITY DEFINER` RPCs run directly under each user's authenticated Supabase session.

---

## Post-Deploy Manual Checklist (Do By Hand)

1. **Google Cloud Console (OAuth + YouTube API)**
   - Add your Vercel production callback URI if using custom domain (Supabase callback stays `https://pgtapnkwadxaysjnnpzh.supabase.co/auth/v1/callback`, which must be present in Authorized Redirect URIs).
   - Ensure the OAuth Consent Screen is **Published** (or includes your allowed test users if kept in Testing mode).
   - Restrict `YOUTUBE_API_KEY` to **YouTube Data API v3** only (and server/IP or empty-referer server usage as appropriate; do **not** apply browser HTTP referer restrictions because Vercel route handlers call YouTube from Node.js without a browser `Referer`).

2. **Supabase Dashboard (`Intent` — `pgtapnkwadxaysjnnpzh`)**
   - **Authentication → URL Configuration**:
     - Set **Site URL** to your production Vercel URL (`https://<your-domain>`).
     - Add `https://<your-domain>/auth/callback` and `https://<your-domain>/**` (and `http://localhost:3000/auth/callback` if testing locally) to **Redirect URLs**.
   - **Authentication → Providers → Google**: confirm Client ID + Client Secret are configured and enabled.
   - **Authentication → Providers → Email / Password Security**: enable **Leaked Password Protection (HaveIBeenPwned)** to clear the remaining `auth_leaked_password_protection` security advisory warning.
   - **Database → Extensions / Cron**: confirm `pg_cron` jobs (`cron_sweep_expired_game_sessions` and `cron_prune_old_records`) are active.

3. **Smoke Walkthrough on Production URL**
   - Visit `/login`, complete Google Sign-In (`prompt=select_account` chooser), verify landing on `/`, test Shorts / Videos / Games / Settings + light/dark toggle + Sign Out & Sign In.
