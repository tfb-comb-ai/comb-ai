"use client";

import { UserRoundSearch } from "lucide-react";

import { Button } from "@/components/ui/button";
import { UserPicker } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/lib/model-editor-text";
import { viewAsPeople } from "@/lib/semantic-model-code";
import { useSpaceIdentity } from "@/lib/space-hooks";


export type ViewAsTarget = { id: string; name: string };






export function ViewAsPicker({
  spaceId,
  value,
  onChange,
  disabled,
}: {
  spaceId: string;
  value: ViewAsTarget | null;
  onChange: (next: ViewAsTarget) => void;
  disabled?: boolean;
}) {
  const { tenant, actor } = useSpaceIdentity();
  return (
    <Tooltip>
      <UserPicker
        value={value?.id ?? ""}
        known={value ? [{ user_id: value.id, display_name: value.name }] : []}
        searchKey={["code", `${tenant}:${actor}`, spaceId, "view-as-people"]}
        search={(q, signal) => viewAsPeople(spaceId, q, signal)}
        onChange={(id, person) => onChange({ id, name: person?.display_name || id })}
        trigger={
          <TooltipTrigger asChild>
            <Button
              size="sm"
              variant={value ? "secondary" : "ghost"}
              disabled={disabled}
              data-slot="trial-view-as"
              data-active={value ? "" : undefined}
            >
              <UserRoundSearch />
              {value ? value.name : t.viewAs()}
            </Button>
          </TooltipTrigger>
        }
      />
      <TooltipContent className="max-w-72">{t.viewAsHint()}</TooltipContent>
    </Tooltip>
  );
}


export function ViewAsBanner({
  target,
  onExit,
  space,
}: {
  target: ViewAsTarget;
  onExit: () => void;

  space?: { id: string; permissions: readonly string[] };
}) {

  const [before, after] = t.viewAsBanner("\u0001").split("\u0001");
  return (
    <div
      role="status"
      data-slot="trial-view-as-banner"
      className="bg-warning/10 flex min-h-9 shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs"
    >
      <UserRoundSearch className="text-warning size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {before}
        <UserRef
          id={target.id}
          name={target.name}
          space={space?.id}
          spacePerms={space?.permissions}
        />
        {after}
      </span>
      <Button size="xs" variant="ghost" onClick={onExit}>
        {t.viewAsExit()}
      </Button>
    </div>
  );
}
