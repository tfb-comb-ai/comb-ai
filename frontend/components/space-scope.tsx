"use client";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";









import { Globe2, User, Users } from "lucide-react";

import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { spaceDisplayLabel } from "@/lib/space-label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const PLATFORM = "__platform__";

export function SpaceScopeBadge({ spaceId }: { spaceId?: string | null }) {
  const { locale: uiLocale } = useLocale();

  const { spaces } = useSpace();
  const { me } = useSpaceIdentity();
  if (!spaceId) {
    return (
      <Badge variant="outline" className="gap-1 rounded-sm text-[10px]">
        <Globe2 className="size-3" /> {translate("host:m_910887705c7a")}{" "}
      </Badge>
    );
  }
  const space = spaces.find((s) => s.id === spaceId);
  const personal = space?.kind === "personal";
  const Icon = personal ? User : Users;
  const label = space
    ? spaceDisplayLabel(
        { ...space, name: localizedRecordField(space, "name", uiLocale) },
        me.data?.actor_id,
      )
    : undefined;
  return (
    <Badge variant="secondary" className="gap-1 rounded-sm text-[10px]">
      <Icon className="size-3" />
      {label
        ? label.owner
          ? translate("common:settings.spaceWithOwner", label)
          : label.name
        : translate("host:m_07c62e1c79e8")}
    </Badge>
  );
}





export function SpaceOwnerSelect({
  id,
  value,
  onChange,
  allowPlatform = true,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (spaceId: string | null) => void;
  allowPlatform?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const { current } = useSpace();
  const { me } = useSpaceIdentity();
  const label = current
    ? spaceDisplayLabel(
        { ...current, name: localizedRecordField(current, "name", uiLocale) },
        me.data?.actor_id,
      )
    : undefined;
  return (
    <Select
      value={value ?? PLATFORM}
      onValueChange={(next) => onChange(next === PLATFORM ? null : next)}
    >
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {current ? (
          <SelectItem value={current.id}>
            {label?.owner ? translate("common:settings.spaceWithOwner", label) : label?.name}
          </SelectItem>
        ) : null}
        {allowPlatform ? (
          <SelectItem value={PLATFORM}>{translate("host:m_a8484169ee30")}</SelectItem>
        ) : null}
      </SelectContent>
    </Select>
  );
}
