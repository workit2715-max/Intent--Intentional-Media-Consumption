import { DashboardClient } from "@/components/dashboard/DashboardClient";
import { getServerIntentState } from "@/lib/intent/serverState";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { state, userName, userEmail } = await getServerIntentState();

  return (
    <DashboardClient
      initialState={state}
      userName={userName}
      userEmail={userEmail}
    />
  );
}
