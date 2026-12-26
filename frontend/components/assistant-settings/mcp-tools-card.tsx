"use client";

import { toast } from "sonner";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { translate } from "@/i18n/runtime";
import { useAiSettings, useMcpTools, useSaveAiSettings } from "@/lib/ai-hooks";
import { t } from "@/lib/assistant/text";





export function McpToolsCard() {
  const tools = useMcpTools();
  const settings = useAiSettings();
  const save = useSaveAiSettings();
  if (tools.isPending || settings.isPending) return <Skeleton className="h-40 w-full" />;
  const saved = {
    onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
    onError: (e: Error) => toast.error(e.message),
  };
  const list = tools.data ?? [];
  const toggle = (name: string, enabled: boolean) => {
    const disabled = list
      .filter((tool) => (tool.name === name ? !enabled : !tool.enabled))
      .map((tool) => tool.name);
    save.mutate({ mcp_disabled_tools: disabled }, saved);
  };
  return (
    <Card data-slot="mcp-tools">
      <CardHeader>
        <CardTitle>{translate("host:m_b5ce7b21ed09")}</CardTitle>
        <p className="text-muted-foreground text-sm">{translate("host:m_27c9296698a9")}</p>
      </CardHeader>
      <CardContent>
        <div
          className="flex items-start justify-between gap-4 border-b pb-3"
          data-slot="mcp-people-info"
        >
          <label htmlFor="mcp-people-info" className="min-w-0 text-sm">
            {translate("host:m_d69b3cf3b544")}
            <span className="text-muted-foreground mt-1 block text-xs">
              {translate("host:m_680236d286b1")}
            </span>
          </label>
          <Switch
            id="mcp-people-info"
            checked={settings.data?.mcp_people_info ?? false}
            disabled={save.isPending}
            onCheckedChange={(on) => save.mutate({ mcp_people_info: on }, saved)}
          />
        </div>
        <ul className="divide-y" data-slot="mcp-tool-switches">
          {list.map((tool) => (
            <li key={tool.name} className="flex items-center justify-between gap-4 py-2">
              <span className="min-w-0 text-sm">
                {t.toolTitle(tool.name)}
                <code className="text-muted-foreground ml-2 text-xs">{tool.name}</code>
              </span>
              <Switch
                aria-label={t.toolTitle(tool.name)}
                data-tool={tool.name}
                checked={tool.enabled}
                disabled={save.isPending}
                onCheckedChange={(enabled) => toggle(tool.name, enabled)}
              />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
