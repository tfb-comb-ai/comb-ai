"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useContentGuardEvents } from "@/lib/ai-hooks";

const PAGE = 50;
const ACTIONS = ["", "deny", "mask", "log"] as const;

const direction = (value: string) =>
  value === "inbound"
    ? translate("host:m_38744132b501")
    : value === "outbound"
      ? translate("host:m_f3f512648742")
      : value === "tool"
        ? translate("host:m_d7fea1743a9d")
        : value;


export function ContentGuardEvents() {
  const { locale } = useLocale();
  const [action, setAction] = useState<(typeof ACTIONS)[number]>("");
  const [offset, setOffset] = useState(0);
  const events = useContentGuardEvents(action, offset, PAGE);
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" });
  const data = events.data;
  return (
    <section className="space-y-2 pt-4" data-slot="content-guard-events">
      <h3 className="text-sm font-medium">{translate("host:m_757788ba5d23")}</h3>
      <div className="flex flex-wrap items-center gap-2">
        {ACTIONS.map((value) => (
          <Button
            key={value || "all"}
            type="button"
            size="sm"
            variant={action === value ? "secondary" : "outline"}
            aria-pressed={action === value}
            onClick={() => {
              setAction(value);
              setOffset(0);
            }}
          >
            {value || translate("host:m_5c55a67935af")}
          </Button>
        ))}
      </div>
      {events.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {data && data.items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{translate("host:m_50af2793d06a")}</p>
      ) : null}
      {data && data.items.length > 0 ? (
        <>
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left text-xs">
              <tr>
                <th className="py-1">{translate("host:m_8b6ff498515b")}</th>
                <th>{translate("host:m_0d0e1a86b3aa")}</th>
                <th>{translate("host:m_1121471a0ff4")}</th>
                <th>{translate("host:m_be37d84119d6")}</th>
                <th>{translate("host:m_6820ca4b052d")}</th>
                <th>{translate("host:m_edfd70b48403")}</th>
                <th>{translate("host:m_25d7abe5864a")}</th>
                <th>{translate("host:m_91d5a2882620")}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id} className="border-t align-top" data-action={row.action}>
                  <td className="py-1 whitespace-nowrap tabular-nums">
                    {time.format(new Date(row.occurred_at))}
                  </td>
                  <td>
                    <UserRef id={row.actor_id} name={row.actor_name || row.actor_email} />
                  </td>
                  <td>{direction(row.direction ?? "")}</td>
                  <td>
                    <code>{row.action}</code>
                  </td>
                  <td>{row.rule_name || row.rule_id}</td>
                  <td className="text-xs">{row.risk}</td>
                  <td>{row.model}</td>
                  <td className="font-mono text-xs">{row.request_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              {translate("host:m_cd1c07665612", {
                v0: offset + 1,
                v1: offset + data.items.length,
                v2: data.total,
              })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE))}
            >
              {translate("host:m_c9b9ae7a6144")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={offset + PAGE >= data.total}
              onClick={() => setOffset(offset + PAGE)}
            >
              {translate("host:m_8a8542f69648")}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
