import { ShortsClient } from "@/components/shorts/ShortsClient";
import { getServerIntentState } from "@/lib/intent/serverState";

export const dynamic = "force-dynamic";

export default async function ShortsPage() {
  const { state, userName, userEmail } = await getServerIntentState();

  return (
    <ShortsClient
      initialState={state}
      userName={userName}
      userEmail={userEmail}
    />
  );
}
