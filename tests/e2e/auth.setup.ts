import fs from "node:fs";
import path from "node:path";
import { expect, test as setup } from "@playwright/test";
import {
  createTestAdminClient,
  E2E_USER_EMAIL,
  ensureSeededE2EUser,
  resetUserTestState,
  STORAGE_STATE_PATH,
} from "./helpers/testEnv";

setup("authenticate seeded Intent_test user and save storageState", async ({ page }) => {
  const { userId } = await ensureSeededE2EUser();
  await resetUserTestState(userId);

  const admin = createTestAdminClient();
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: E2E_USER_EMAIL,
  });
  if (linkErr || !linkData?.properties?.hashed_token) {
    throw linkErr ?? new Error("Failed to generate magiclink token for seeded test user");
  }

  const tokenHash = linkData.properties.hashed_token;
  await page.goto(`/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=/`, {
    waitUntil: "networkidle",
  });

  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole("navigation").first()).toBeVisible({ timeout: 15000 });

  fs.mkdirSync(path.dirname(STORAGE_STATE_PATH), { recursive: true });
  await page.context().storageState({ path: STORAGE_STATE_PATH });
});
