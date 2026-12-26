"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Button } from "@/components/ui/button";
import { SpaceSettings } from "@/components/spaces/space-settings";
import { SpaceDirectory } from "@/components/spaces/space-directory";
import { GovernancePanel, GovernanceError } from "@/components/spaces/governance-shared";
import { useSpaceIdentity, useSpaces } from "@/lib/space-hooks";
import { managedSpace } from "@/lib/space-settings-state";
import { resolveSettingsRoute, settingsHref } from "@/lib/settings-route";

function SpacesContent() {
  useLocale();
  const pathname = usePathname();
  const search = useSearchParams();
  const route = resolveSettingsRoute(pathname, new URLSearchParams(search.toString()));
  const spaces = useSpaces({ counts: true });
  const { tenant, actor } = useSpaceIdentity();
  if (!route?.targetSpace) return <SpaceDirectory members={route?.section === "member-spaces"} />;
  if (!actor || spaces.isPending) return <p role="status">{t("common:loading")}</p>;
  if (spaces.error)
    return <GovernanceError error={spaces.error} retry={() => void spaces.refetch()} />;
  const space = managedSpace(spaces.data ?? [], route.targetSpace);
  if (!space)
    return (
      <GovernancePanel
        title={t("common:settings.spaceUnavailable")}
        description={t("common:settings.spaceUnavailableHelp")}
      >
        <Button asChild variant="outline" className="w-fit">
          <Link href={settingsHref({ scope: "spaces", section: "overview" })}>
            {t("common:settings.mySpaces")}
          </Link>
        </Button>
      </GovernancePanel>
    );
  return (
    <SpaceSettings
      key={`${tenant}:${actor}:${space.id}`}
      space={space}
      allSpaces={spaces.data ?? []}
      section={route.section}
    />
  );
}

export default function SpacesPage() {
  return (
    <Suspense fallback={null}>
      <SpacesContent />
    </Suspense>
  );
}
