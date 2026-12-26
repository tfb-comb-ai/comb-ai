"use client";

import ConnectionsPage from "@/app/(app)/admin/connections/page";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { SpaceConnectionManager } from "./space-connections";






export function SpaceDataConnections({
  space,
  allSpaces,
}: {
  space: SpaceSummary;
  allSpaces: SpaceSummary[];
}) {
  return (
    <SpaceConnectionManager space={space} allSpaces={allSpaces}>
      {(spaceData) => <ConnectionsPage scope="space" spaceId={space.id} spaceData={spaceData} />}
    </SpaceConnectionManager>
  );
}
