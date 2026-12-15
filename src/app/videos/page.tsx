import { VideosClient } from "@/components/videos/VideosClient";
import { getServerIntentState } from "@/lib/intent/serverState";

export const dynamic = "force-dynamic";

export default async function VideosPage() {
  const { state, userName, userEmail } = await getServerIntentState();

  return (
    <VideosClient
      initialState={state}
      userName={userName}
      userEmail={userEmail}
    />
  );
}
