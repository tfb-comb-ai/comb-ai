"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { docUrl } from "@/lib/docs";
import {
  fromOffice,
  fromPlatform,
  groupNote,
  groupTitle,
  groupTools,
  useMcpCatalog,
  useOfficeMcpTools,
} from "@/lib/mcp-catalog";





export function McpToolCatalog() {
  useLocale();
  const platform = useMcpCatalog();
  const office = useOfficeMcpTools();
  if (platform.isPending) return <Skeleton className="h-40 w-full" />;
  if (platform.isError) return null;
  const groups = groupTools([
    ...platform.data.map(fromPlatform),
    ...(office.data ?? []).map(fromOffice),
  ]);
  return (
    <section className="space-y-3" data-slot="mcp-tool-catalog">
      <h3 className="text-sm font-semibold">{translate("host:m_3f5369bbde7a")}</h3>
      <div className="grid gap-3 md:grid-cols-2">
        {groups.map(({ group, tools }) => (
          <div key={group} className="rounded-lg border p-3" data-group={group}>
            <p className="text-sm font-medium">{groupTitle(group)}</p>
            {groupNote(group) ? (
              <p className="text-muted-foreground mt-0.5 text-xs">{groupNote(group)}</p>
            ) : null}
            <ul className="mt-2 space-y-1.5">
              {tools.map((tool) => (
                <li
                  key={tool.name}
                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
                  data-tool={tool.name}
                >
                  <code className="figure text-xs">{tool.name}</code>
                  <span className={tool.enabled ? undefined : "text-muted-foreground"}>
                    {tool.summary}
                  </span>
                  {!tool.readOnly ? (
                    <Badge variant="outline" className="rounded-sm text-[10px]">
                      {translate("host:m_cbbb0634876a")}
                    </Badge>
                  ) : null}
                  {!tool.enabled ? (
                    <Badge variant="secondary" className="rounded-sm text-[10px]">
                      {translate("host:m_fd5826ff1412")}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}


export function McpClientList() {
  useLocale();
  const clients: [string, string][] = [
    [translate("host:m_57975e7708ef"), translate("host:m_e096e1017ced")],
    ["ChatGPT", translate("host:m_d7cccb0d1a2d")],
    [translate("host:m_a46a3ba08865"), translate("host:m_cac6cc77adfc")],
    ["Claude Code", translate("host:m_10ebba47a6b0")],
    ["Cursor", translate("host:m_21c1f6b34032")],
  ];
  return (
    <section className="space-y-2" data-slot="mcp-clients">
      <h3 className="text-sm font-semibold">{translate("host:m_ca625d625aef")}</h3>
      <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {clients.map(([name, how]) => (
          <li key={name}>
            <span className="font-medium">{name}</span>
            <span className="text-muted-foreground"> · {how}</span>
          </li>
        ))}
        <li className="sm:col-span-2">
          <span className="font-medium">{translate("host:m_b75a36cfd8bc")}</span>
          <span className="text-muted-foreground"> · {translate("host:m_2fde203744f2")}</span>
          <Link
            href={docUrl("access/mcp")}
            className="text-primary underline-offset-4 hover:underline"
          >
            {translate("host:m_9455017eaf6f")}
          </Link>
        </li>
      </ul>
    </section>
  );
}
