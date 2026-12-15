import { GamesClient } from "@/components/games/GamesClient";
import { getServerIntentState } from "@/lib/intent/serverState";

export const dynamic = "force-dynamic";

export default async function GamesPage() {
  const { state, userName, userEmail } = await getServerIntentState();

  return (
    <GamesClient
      initialState={state}
      userName={userName}
      userEmail={userEmail}
    />
  );
}
