"use client";
import { translate } from "@/i18n/runtime";
import { ChevronRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserPicker } from "@/components/user-picker";
import type {
  AccessCatalogModel,
  DataAccessGroupOut,
  EffectiveViewAccess,
  SpaceSummary,
} from "@/lib/contracts.gen";
import { tabHref } from "@/lib/data-permissions";
import { startFromGroups } from "@/lib/person-adjust";
import {
  useDataAccessGroups,
  useEffectiveModelAccess,
  usePersonRowScopes,
} from "@/lib/row-policy-hooks";
import { useSpaceResource } from "@/lib/space-hooks";
import { canReadSpaceRoster } from "@/lib/space-role-assignments";
import { AccessTree } from "./access-tree";
import { useCatalog } from "./data-access-groups";
import { PersonAdjust } from "./person-adjust";
import { QueryError } from "./space-settings";

const REASONS: Record<string, string> = {
  no_account: "host:m_290df0a3e59a",
  ambiguous_name: "host:m_4d9daa016120",
  blank: "host:m_6e42298f3157",
  conflict: "host:m_670e1e36f688",
  duplicate: "host:m_dbf63fbc3f18",
  not_in_table: "host:m_ba09d4fbe9a5",
  no_table: "host:m_c5bad681084b",
};


export function PersonAccess({ space }: { space: SpaceSummary }) {
  const search = useSearchParams();
  const router = useRouter();
  const userId = search.get("user") ?? "";
  const people = useSpaceResource(space.id, "members", canReadSpaceRoster(space.permissions));
  const catalog = useCatalog(space.id, !!userId);
  const groups = useDataAccessGroups(space.id, !!userId);
  const [adjusting, setAdjusting] = useState(false);
  const canEdit = space.permissions.includes("rowpolicy.manage") && !space.archived;
  const name = people.data?.find((p) => p.user_id === userId)?.display_name ?? userId;
  return (
    <div className="flex flex-col gap-4" data-person-access>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <UserPicker
          people={people.data ?? []}
          value={userId}
          onChange={(id) => router.replace(tabHref(search, "people", id))}
          aria-label={translate("host:m_45bf847b470d")}
          className="w-72"
        />
        {userId && canEdit && (
          <Button size="sm" onClick={() => setAdjusting(true)} data-person-adjust-open>
            {translate("host:m_85da4df9a46b")}
          </Button>
        )}
      </div>
      {!userId ? (
        <p className="text-muted-foreground text-sm">{translate("host:m_473446cefd74")}</p>
      ) : (
        <>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{translate("host:m_73edd773942c")}</h3>
            <RowScopes spaceId={space.id} userId={userId} />
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{translate("host:m_6f2d4b3ae6f1")}</h3>
            <QueryError error={catalog.error ?? groups.error} />
            {(catalog.data ?? []).map((model) => (
              <ModelAccess
                key={`${userId}:${model.model}`}
                spaceId={space.id}
                userId={userId}
                model={model}
                groups={groups.data ?? []}
              />
            ))}
          </section>
          {adjusting && (
            <PersonAdjust
              space={space}
              userId={userId}
              name={name}
              onClose={() => setAdjusting(false)}
            />
          )}
        </>
      )}
    </div>
  );
}

function RowScopes({ spaceId, userId }: { spaceId: string; userId: string }) {
  const scopes = usePersonRowScopes(spaceId, userId);
  if (scopes.error) return <QueryError error={scopes.error} />;
  if (!scopes.data) return null;
  if (!scopes.data.length)
    return <p className="text-muted-foreground text-sm">{translate("host:m_636f2fc2a627")}</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm" data-person-row-scopes>
      {scopes.data.map((s) => (
        <li
          key={s.policy_id}
          className="flex flex-wrap items-center gap-2"
          data-person-row={s.policy_id}
        >
          <span className="font-medium">{s.name}</span>
          {s.status === "all" ? (
            <Badge variant="secondary">{translate("host:m_1c32464abfd4")}</Badge>
          ) : s.status === "unmatched" ? (
            <span className="text-destructive">
              {translate("host:m_d3189025e469")}
              {s.reason ? `（${translate(REASONS[s.reason] ?? s.reason)}）` : ""}
            </span>
          ) : (
            <>
              {s.status === "not_member" && (
                <Badge variant="outline">{translate("host:m_4948b3202f93")}</Badge>
              )}
              {(s.values ?? []).length ? (
                <span className="break-all">{(s.values ?? []).join("、")}</span>
              ) : (
                <span className="text-muted-foreground">{translate("host:m_2a9128e4a328")}</span>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}


export function SourceBadge({
  view,
  groups,
}: {
  view: EffectiveViewAccess;
  groups: readonly DataAccessGroupOut[];
}) {
  if (view.source === "override")
    return (
      <Badge variant="default" className="text-xs" data-view-source="override">
        {translate(view.accessible ? "host:m_4e37b2bb993b" : "host:m_b5752bb03ec3")}
      </Badge>
    );
  if (view.source === "groups")
    return (
      <Badge variant="secondary" className="text-xs" data-view-source="groups">
        {translate("host:m_e969c9dbc49a", {
          v0: (view.groups ?? [])
            .map((id) => groups.find((g) => g.id === id)?.name ?? id)
            .join("、"),
        })}
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-xs" data-view-source="none">
      {translate("host:m_4f3f8c07b242")}
    </Badge>
  );
}


function ModelAccess({
  spaceId,
  userId,
  model,
  groups,
}: {
  spaceId: string;
  userId: string;
  model: AccessCatalogModel;
  groups: readonly DataAccessGroupOut[];
}) {
  const [open, setOpen] = useState(false);
  const eff = useEffectiveModelAccess(spaceId, userId, model.model, open);
  const fieldsOf = (view: string) => model.views.find((v) => v.view === view)?.fields ?? [];
  const views = eff.data?.views ?? [];
  return (
    <div className="rounded-md border p-2" data-person-model={model.model}>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left text-sm font-medium"
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight className={`size-4 transition-transform ${open ? "rotate-90" : ""}`} />
        {model.name}
        <code className="text-muted-foreground text-xs">{model.model}</code>
      </button>
      {open && (
        <div className="mt-2 space-y-2 pl-6">
          {!model.view_access_enabled && (
            <p className="text-muted-foreground text-xs">{translate("host:m_385c735a11bd")}</p>
          )}
          <QueryError error={eff.error} />
          {eff.data && (
            <AccessTree
              catalog={[model]}
              readOnly
              hideModels
              value={views
                .filter((v) => v.accessible)
                .map((v) => startFromGroups(model.model, v, fieldsOf(v.view)))}
              viewNote={(_, view) => {
                const v = views.find((x) => x.view === view);
                return v ? <SourceBadge view={v} groups={groups} /> : null;
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
