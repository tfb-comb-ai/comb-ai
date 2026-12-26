"use client";



import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Switch } from "@/components/ui/switch";
import { useGovernanceWrite } from "@/lib/authorization-hooks";
import type { ResourceAccess, SpaceSummary } from "@/lib/contracts.gen";

type Action = NonNullable<ResourceAccess["switchable_actions"]>[number];

export function ResourceSwitches({
  space,
  kind,
  resourceId,
  access,
  canManage,
  onSaved,
}: {
  space: SpaceSummary;
  kind: string;
  resourceId: string;
  access: ResourceAccess;
  canManage: boolean;
  onSaved: (access: ResourceAccess) => void;
}) {
  useLocale();
  const write = useGovernanceWrite(space.id);
  const switchable = access.switchable_actions ?? [];
  const disabled = new Set(access.disabled_actions ?? []);
  if (!switchable.length) return null;
  const toggle = async (action: Action, on: boolean) => {
    const next = switchable.filter((a) => (a === action ? !on : disabled.has(a)));
    try {
      const saved = await write.mutateAsync({
        method: "PUT",
        suffix: `resources/${kind}/${encodeURIComponent(resourceId)}/access/switches`,
        body: { expected_revision: access.revision, disabled_actions: next },
      });
      onSaved(saved as ResourceAccess);
      toast.success(t("common:settings.switches.saved"));
    } catch (error) {

      toast.error(error instanceof Error ? error.message : t("common:settings.switches.failed"));
    }
  };
  return (
    <section className="flex flex-col gap-3" data-slot="resource-switches">
      <div>
        <h3 className="text-sm font-semibold">{t("common:settings.switches.title")}</h3>
        <p className="text-muted-foreground mt-1 text-xs">
          {t(canManage ? "common:settings.switches.help" : "common:settings.switches.readonlyHelp")}
        </p>
      </div>
      <div className="flex flex-col divide-y rounded-md border">
        {switchable.map((action) => {
          const id = `switch-${action}`;
          const on = !disabled.has(action);
          return (
            <div key={action} className="flex items-start justify-between gap-4 px-3 py-2.5">
              <label htmlFor={id} className="min-w-0">
                <span className="text-sm font-medium">
                  {t(`common:settings.switches.${action}`)}
                </span>
                <span className="text-muted-foreground block text-xs">
                  {t(`common:settings.switches.${action}Help`)}
                </span>
              </label>
              <Switch
                id={id}
                checked={on}
                disabled={!canManage || write.isPending}
                onCheckedChange={(checked) => void toggle(action, checked)}
                aria-label={t(`common:settings.switches.${action}`)}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
