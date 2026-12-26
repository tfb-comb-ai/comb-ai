





import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { SpacePersonProfile, UserRef } from "@/lib/contracts.gen";
import { canReadSpaceRoster } from "@/lib/space-role-assignments";
import { useSpaceIdentity } from "@/lib/space-hooks";

export type { UserRef } from "@/lib/contracts.gen";

type Waiter = { resolve: (ref: UserRef) => void; reject: (error: unknown) => void };

const MAX_BATCH = 500;
let pending = new Map<string, Waiter[]>();
let scheduled = false;

async function flush(): Promise<void> {
  scheduled = false;
  const batch = pending;
  pending = new Map();
  const ids = [...batch.keys()];
  for (let at = 0; at < ids.length; at += MAX_BATCH) {
    const chunk = ids.slice(at, at + MAX_BATCH);
    try {
      const rows = await api.post<UserRef[]>("/users/lookup", { ids: chunk });
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const id of chunk) {
        const row = byId.get(id) ?? { id, kind: "unknown" as const };
        batch.get(id)?.forEach((w) => w.resolve(row));
      }
    } catch (error) {
      for (const id of chunk) batch.get(id)?.forEach((w) => w.reject(error));
    }
  }
}


export function lookupUser(id: string): Promise<UserRef> {
  return new Promise((resolve, reject) => {
    const waiters = pending.get(id) ?? [];
    waiters.push({ resolve, reject });
    pending.set(id, waiters);
    if (!scheduled) {
      scheduled = true;
      setTimeout(() => void flush(), 0);
    }
  });
}

export function useUserRef(id: string | null | undefined) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({

    queryKey: ["user-ref", tenant, actor, id],
    queryFn: () => lookupUser(id!),
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
  });
}






export function profileSections(
  perms: readonly string[] | undefined,
  profile?: SpacePersonProfile,
): { space: boolean; data: boolean } {
  const space = Boolean(profile && perms && canReadSpaceRoster(perms));
  return { space, data: space && Boolean(profile?.data) };
}





export function useSpacePerson(
  space: string | undefined,
  id: string | null | undefined,
  enabled: boolean,
) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: ["space-person", tenant, actor, space, id],
    queryFn: ({ signal }) =>
      api.get<SpacePersonProfile>(
        `/spaces/${encodeURIComponent(space!)}/people/${encodeURIComponent(id!)}`,
        signal,
      ),
    enabled: enabled && Boolean(space && id),
    staleTime: 60_000,
    retry: false,
  });
}
