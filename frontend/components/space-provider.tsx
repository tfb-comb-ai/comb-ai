"use client";











import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { useSpaceIdentity, useSpaces } from "@/lib/space-hooks";
import {
  chooseSpace,
  readSpaceChoice,
  rememberSpaceHere,
  selectSpace,
} from "@/lib/space-selection";

interface SpaceContextValue {
  spaces: SpaceSummary[];
  current: SpaceSummary | undefined;
  setCurrentId: (id: string) => void;
  isLoading: boolean;
}

const FALLBACK: SpaceContextValue = {
  spaces: [],
  current: undefined,
  setCurrentId: () => {},
  isLoading: false,
};

const SpaceContext = createContext<SpaceContextValue>(FALLBACK);

export function SpaceProvider({ children }: { children: React.ReactNode }) {
  useLocale();
  const { data, isLoading, error, refetch } = useSpaces();
  const { me } = useSpaceIdentity();
  const actorId = me.data?.actor_id;


  const [wantedId, setWantedId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : readSpaceChoice(),
  );

  const spaces = useMemo(() => data ?? [], [data]);


  const current = useMemo(
    () => selectSpace(spaces, wantedId, actorId),
    [spaces, wantedId, actorId],
  );

  const currentId = current?.id;
  useEffect(() => {
    if (currentId) rememberSpaceHere(currentId);
  }, [currentId]);

  const value = useMemo<SpaceContextValue>(
    () => ({
      spaces,
      current,
      isLoading,
      setCurrentId: (id) => {
        setWantedId(id);
        chooseSpace(id);
      },
    }),
    [spaces, current, isLoading],
  );




  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (data) setReady(true);
  }, [data]);


  if (!data && isLoading && !ready) {
    return (
      <div className="flex min-h-svh items-center justify-center gap-2" role="status">
        <Spinner /> {translate("host:m_1ce4a0f554ea")}
      </div>
    );
  }
  if (!data && error) {
    return (
      <div className="flex min-h-svh items-center justify-center p-4">
        <Alert variant="destructive" className="max-w-md">
          <AlertTitle>{translate("common:settings.spaceLoadError")}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <p>{error.message}</p>
            <Button variant="outline" onClick={() => void refetch()}>
              {translate("common:settings.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  return <SpaceContext.Provider value={value}>{children}</SpaceContext.Provider>;
}

export function useSpace() {
  return useContext(SpaceContext);
}





export function useSpaceCard(spaceId: string | null | undefined): {
  space?: string;
  spacePerms?: readonly string[];
} {
  const { spaces } = useContext(SpaceContext);
  if (!spaceId) return {};
  return { space: spaceId, spacePerms: spaces.find((s) => s.id === spaceId)?.permissions };
}





export function SpaceOverride({
  spaceId,
  children,
}: {
  spaceId: string;
  children: React.ReactNode;
}) {
  const outer = useContext(SpaceContext);
  const current = outer.spaces.find((space) => space.id === spaceId);
  const value = useMemo(() => ({ ...outer, current }), [outer, current]);
  return <SpaceContext.Provider value={value}>{children}</SpaceContext.Provider>;
}
