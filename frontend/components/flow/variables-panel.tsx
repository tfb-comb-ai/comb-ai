"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";












import { Braces, Lock } from "lucide-react";

import { PanelShell } from "@/components/flow/panel-shell";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useVariables } from "@/lib/hooks";
import { cn } from "@/lib/utils";

const SCOPE_LABEL: Record<string, string> = {
  get system() {
    return translate("host:m_63d6b47116de");
  },
  get personal() {
    return translate("host:m_7f1d9dd04cd1");
  },
};

interface Props {
  enabled: string[];
  onChange: (ids: string[]) => void;
  readOnly?: boolean;
}

export function VariablesPanel({ enabled, onChange, readOnly }: Props) {
  const { locale: uiLocale } = useLocale();

  const variables = useVariables();
  const rows = variables.data ?? [];
  const on = new Set(enabled);



  const dangling = enabled.filter((id) => !rows.some((r) => r.id === id));

  const toggle = (id: string) => {
    onChange(on.has(id) ? enabled.filter((x) => x !== id) : [...enabled, id]);
  };

  const groups = rows.reduce<Record<string, typeof rows>>((acc, row) => {
    (acc[row.group_name] ??= []).push(row);
    return acc;
  }, {});

  return (
    <PanelShell
      title={translate("host:m_a772fa4ebe36")}
      hint={translate("host:m_aac3d672bbfd", { v0: enabled.length })}
    >
      <div className="space-y-3 p-2">
        {variables.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="text-muted-foreground px-2 py-6 text-center text-xs">
            <Braces className="mx-auto mb-2 size-5 opacity-50" />{" "}
            {translate("host:m_bca32b2b5e0b")}{" "}
          </div>
        ) : null}

        {dangling.length > 0 ? (
          <p className="text-destructive px-2 text-xs">
            {" "}
            {translate("host:m_90ce0f66f094")} {dangling.length}{" "}
            {translate("host:m_13f11aa12d4e")}{" "}
          </p>
        ) : null}

        {Object.entries(groups).map(([group, items]) => (
          <div key={group}>
            <p className="text-muted-foreground px-2 pb-1 text-[11px]">{group}</p>
            {items.map((row) => (
              <label
                key={row.id}
                className={cn(
                  "flex items-center gap-2 rounded-sm px-2 py-1.5",
                  readOnly ? "opacity-60" : "hover:bg-muted/60 cursor-pointer",
                )}
              >
                <Switch
                  checked={on.has(row.id)}
                  disabled={readOnly}
                  onCheckedChange={() => toggle(row.id)}
                  aria-label={translate("host:m_96ede70f8819", { v0: row.name })}
                />
                <span className="min-w-0 flex-1">
                  <span className="figure block truncate text-xs">{`{{var.${row.name}}}`}</span>
                  {row.label_zh || row.description ? (
                    <span className="text-muted-foreground block truncate text-[11px]">
                      {row.label_zh || row.description}
                    </span>
                  ) : null}
                </span>
                <Badge variant="secondary" className="rounded-sm text-[10px]">
                  {SCOPE_LABEL[row.scope] ?? row.scope}
                </Badge>
              </label>
            ))}
          </div>
        ))}

        <p className="text-muted-foreground border-t px-2 pt-2 text-[11px]">
          <Lock className="mr-1 inline size-3" /> {translate("host:m_bbdf1e3c8cc4")}{" "}
          <span className="figure">{translate("host:m_99cdde58b9b7")}</span>
          {translate("host:m_b1d7fb5343f4")}{" "}
        </p>
      </div>
    </PanelShell>
  );
}
