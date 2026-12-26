import {
  Calendar,
  CalendarClock,
  CaseSensitive,
  Filter,
  Hash,
  MapPin,
  Sigma,
  ToggleLeft,
  type LucideIcon,
} from "lucide-react";

import { translate } from "@/i18n/runtime";
import type { MemberKind } from "@/lib/view-columns";
import { cn } from "@/lib/utils";


export const KIND_ICON: Record<MemberKind, LucideIcon> = {
  dimension: Hash,
  measure: Sigma,
  segment: Filter,
};

export const KIND_LABEL: Record<MemberKind | "missing", string> = {
  get dimension() {
    return translate("host:m_4fa164bacd53");
  },
  get measure() {
    return translate("host:m_105181cf0135");
  },
  get segment() {
    return translate("host:m_01818eb451f6");
  },
  get missing() {
    return translate("host:m_c1f33a5fd75e");
  },
};

const KIND_COLOR: Record<MemberKind, string> = {
  dimension: "text-sky-600 dark:text-sky-400",
  measure: "text-amber-600 dark:text-amber-400",
  segment: "text-violet-600 dark:text-violet-400",
};






function dimensionIcon(type: string | undefined, dateOnly: boolean): LucideIcon {
  if (type === "number") return Hash;
  if (type === "time") return dateOnly ? Calendar : CalendarClock;
  if (type === "boolean") return ToggleLeft;
  if (type === "geo") return MapPin;
  return CaseSensitive;
}

export function KindIcon({
  kind,
  type,
  dateOnly = false,
  className,
}: {
  kind?: MemberKind;

  type?: string;
  dateOnly?: boolean;
  className?: string;
}) {
  if (!kind) return <span className={cn("size-3.5 shrink-0", className)} />;
  const Icon = kind === "dimension" ? dimensionIcon(type, dateOnly) : KIND_ICON[kind];
  return (
    <Icon
      aria-hidden
      data-kind={kind}
      data-type={kind === "dimension" ? (type ?? "string") : undefined}
      className={cn("size-3.5 shrink-0", KIND_COLOR[kind], className)}
    />
  );
}


export const MEMBER_DRAG = "application/x-shuzi-view-member";
export type MemberDrag = { joinPath: string; member: string; from: "tree" | "columns" };
