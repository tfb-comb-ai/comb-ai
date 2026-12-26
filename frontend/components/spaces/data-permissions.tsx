"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { translate } from "@/i18n/runtime";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { type DataPermissionTab, tabFromSearch, tabHref } from "@/lib/data-permissions";
import { DataAccessGroups } from "./data-access-groups";
import { PersonAccess } from "./person-access";
import { RowPolicies } from "./row-policies";


export function DataPermissions({ space }: { space: SpaceSummary }) {
  const search = useSearchParams();
  const router = useRouter();
  const tab = tabFromSearch(search);
  return (
    <Tabs
      value={tab}
      onValueChange={(next) =>
        router.replace(tabHref(search, next as DataPermissionTab, search.get("user") ?? undefined))
      }
    >
      <TabsList>
        <TabsTrigger value="rules" data-permission-tab="rules">
          {translate("host:m_73edd773942c")}
        </TabsTrigger>
        <TabsTrigger value="groups" data-permission-tab="groups">
          {translate("host:m_6f2d4b3ae6f1")}
        </TabsTrigger>
        <TabsTrigger value="people" data-permission-tab="people">
          {translate("host:m_c23e9820321a")}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="rules" className="mt-3">
        <RowPolicies space={space} />
      </TabsContent>
      <TabsContent value="groups" className="mt-3">
        <DataAccessGroups space={space} />
      </TabsContent>
      <TabsContent value="people" className="mt-3">
        <PersonAccess space={space} />
      </TabsContent>
    </Tabs>
  );
}
