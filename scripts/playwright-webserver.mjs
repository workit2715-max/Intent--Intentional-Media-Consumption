import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const envPath = path.resolve(process.cwd(), ".env.test.local");
if (!fs.existsSync(envPath)) {
  console.error("Missing .env.test.local");
  process.exit(1);
}

const parsed = {};
for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eqIdx = trimmed.indexOf("=");
  if (eqIdx <= 0) continue;
  const key = trimmed.slice(0, eqIdx).trim();
  const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, "");
  parsed[key] = val;
}

const projectRef = parsed.TEST_SUPABASE_PROJECT_REF || "";
const normalizedUrl = new URL(parsed.TEST_SUPABASE_URL || "").origin;
const publishableKey = parsed.TEST_SUPABASE_PUBLISHABLE_KEY || "";

if (
  projectRef !== "cnvwbptmznbspwfqcldb" ||
  !normalizedUrl.includes("cnvwbptmznbspwfqcldb") ||
  normalizedUrl.includes("pgtapnkwadxaysjnnpzh")
) {
  console.error("SAFETY ABORT: playwright-webserver must only run against Intent_test (cnvwbptmznbspwfqcldb).");
  process.exit(1);
}

const childEnv = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: normalizedUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
  NEXT_DIST_DIR: ".next-test",
};

if (process.env.SKIP_TEST_BUILD !== "1") {
  console.log("[playwright-webserver] Building .next-test against Intent_test (cnvwbptmznbspwfqcldb)...");
  const buildRes = spawnSync("npx", ["next", "build"], {
    stdio: "inherit",
    shell: true,
    env: childEnv,
  });
  if (buildRes.status !== 0) {
    process.exit(buildRes.status ?? 1);
  }
}

console.log("[playwright-webserver] Starting Next.js test server on port 3100...");
const server = spawn("npx", ["next", "start", "-p", "3100"], {
  stdio: "inherit",
  shell: true,
  env: childEnv,
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.kill(sig);
    process.exit(0);
  });
}

server.on("exit", (code) => process.exit(code ?? 0));
