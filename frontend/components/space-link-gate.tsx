"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LockKeyhole, Users } from "lucide-react";

import { usePageTabs } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { decideSpaceLink, readLinkedSpace, withoutSpaceParam } from "@/lib/space-link";












export function SpaceLinkGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { spaces, current, isLoading } = useSpace();
  const { activePath } = usePageTabs();


  const [link] = useState(() => ({
    space: readLinkedSpace(window.location.search, pathname),
    path: withoutSpaceParam(pathname, window.location.search),
    anchor: activePath,
  }));
  const decision = decideSpaceLink({
    linked: link.space,
    spaces,
    loading: isLoading,
    currentId: current?.id,
  });


  useEffect(() => {
    if (decision.kind === "here") router.replace(link.path);
  }, [decision.kind, link.path, router]);

  if (decision.kind === "wait") return null;
  const left = activePath !== link.anchor;
  if (left || decision.kind === "none" || decision.kind === "here") return <>{children}</>;

  return (
    <SpaceSwitchPrompt
      target={decision.kind === "switch" ? decision.space : null}
      path={link.path}
    />
  );
}


export function SpaceSwitchPrompt({
  target,
  path,
}: {
  target: { id: string; name: string } | null;
  path: string;
}) {
  const { locale: uiLocale } = useLocale();
  const { activePath, close, switchSpace } = usePageTabs();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">{target ? <Users /> : <LockKeyhole />}</EmptyMedia>
        <EmptyTitle>
          {target
            ? translate("host:m_762ff3bf736f", {
                v0: localizedRecordField(target, "name", uiLocale),
              })
            : translate("host:m_a3c45abda66d")}
        </EmptyTitle>
        <EmptyDescription>
          {target ? translate("host:m_cad3cbcd74fe") : translate("host:m_eecf863a8e9b")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        {target ? (
          <Button onClick={() => switchSpace(target.id, path)}>
            {translate("host:m_bde98352fc0d")}
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => close(activePath)}>
          {translate("host:m_3fd47edce45b")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
