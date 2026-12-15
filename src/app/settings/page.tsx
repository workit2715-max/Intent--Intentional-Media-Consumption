import { SettingsClient } from "@/components/settings/SettingsClient";
import { getServerIntentState } from "@/lib/intent/serverState";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { state, userName, userEmail } = await getServerIntentState();

  return (
    <SettingsClient
      initialState={state}
      userName={userName}
      userEmail={userEmail}
    />
  );
}
