"use client";
import { translate } from "@/i18n/runtime";
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ApiError } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import type {
  AccessCatalogModel,
  AccessGroupView,
  DataAccessOverrideOut,
  SpaceSummary,
} from "@/lib/contracts.gen";
import { fieldsReady } from "@/lib/data-access";
import {
  batchItems,
  diffVsGroups,
  groupsOnly,
  startFromGroups,
  type ViewChoice,
} from "@/lib/person-adjust";
import {
  useDataAccessOverrides,
  useEffectiveModelAccess,
  useSavePersonOverrides,
} from "@/lib/row-policy-hooks";
import { AccessTree } from "./access-tree";
import { StaleGrants, useCatalog } from "./data-access-groups";
import { QueryError } from "./space-settings";

type Choices = Record<string, ViewChoice>;
const k = (model: string, view: string) => `${model}\u0000${view}`;

const ACTIONS: { action: ViewChoice["action"]; key: string }[] = [
  { action: "inherit", key: "host:m_626359d6bdf5" },
  { action: "set", key: "host:m_73226c5765e0" },
  { action: "deny", key: "host:m_0befca89da33" },
];






export function PersonAdjust({
  space,
  userId,
  name,
  onClose,
}: {
  space: SpaceSummary;
  userId: string;
  name: string;
  onClose: () => void;
}) {
  const catalog = useCatalog(space.id);
  const overrides = useDataAccessOverrides(space.id);
  const save = useSavePersonOverrides();
  const [choices, setChoices] = useState<Choices>({});
  const mine = (overrides.data ?? []).filter((o) => o.user_id === userId);
  const list = Object.values(choices);
  const ready = fieldsReady(list.filter((c) => c.action === "set").map((c) => c.draft));

  const close = async () => {
    if (
      batchItems(list, mine).length &&
      !(await confirmDialog({ title: translate("host:m_abef24fa8881") }))
    )
      return;
    onClose();
  };
  const submit = () => {
    const items = batchItems(list, mine);
    if (!items.length) return onClose();
    save.mutate(
      { space_id: space.id, user_id: userId, items },
      {
        onSuccess: (res) => {
          toast.success(
            translate(res.deployment_id ? "host:m_d9d2e49a6f8c" : "host:m_1bd91a7d0c53"),
          );
          onClose();
        },
        onError: (error) =>
          toast.error(
            error instanceof ApiError && error.status === 409
              ? translate("host:m_2a74c139b204")
              : error.message,
          ),
      },
    );
  };
  return (
    <Sheet open onOpenChange={(open) => !open && void close()}>
      <SheetContent className="w-full gap-0 sm:max-w-[720px]" data-person-adjust>
        <SheetHeader>
          <SheetTitle>{translate("host:m_77e0d63c227d", { v0: name })}</SheetTitle>
          <SheetDescription>{translate("host:m_627a393071b8")}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4">
          <QueryError error={catalog.error ?? overrides.error} />
          <StaleGrants
            title={translate("host:m_1561122496cc")}
            items={mine.filter(
              (o) =>
                o.status && o.status !== "ok" && choices[k(o.model, o.view)]?.action !== "inherit",
            )}
            onRemove={(gone) =>
              setChoices((prev) => {
                const next = { ...prev };
                for (const o of gone) {
                  const row = mine.find((m) => m.model === o.model && m.view === o.view);
                  next[k(o.model, o.view)] = {
                    model: o.model,
                    view: o.view,
                    action: "inherit",
                    draft: { model: o.model, view: o.view },
                    revision: row?.revision ?? 0,
                  };
                }
                return next;
              })
            }
          />
          {overrides.data &&
            (catalog.data ?? []).map((model) => (
              <AdjustModel
                key={model.model}
                spaceId={space.id}
                userId={userId}
                model={model}
                mine={mine}
                choices={choices}
                setChoices={setChoices}
              />
            ))}
        </div>
        <SheetFooter className="flex-row items-center justify-end gap-2 border-t">
          {!ready && (
            <span className="text-destructive mr-auto text-xs">
              {translate("host:m_c932e4220326")}
            </span>
          )}
          <Button variant="outline" onClick={() => void close()}>
            {translate("common:cancel")}
          </Button>
          <Button disabled={!ready || save.isPending} onClick={submit} data-adjust-save>
            {translate("common:save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function AdjustModel({
  spaceId,
  userId,
  model,
  mine,
  choices,
  setChoices,
}: {
  spaceId: string;
  userId: string;
  model: AccessCatalogModel;
  mine: readonly DataAccessOverrideOut[];
  choices: Choices;
  setChoices: (update: (prev: Choices) => Choices) => void;
}) {
  const [open, setOpen] = useState(false);
  const eff = useEffectiveModelAccess(spaceId, userId, model.model, open);
  const fieldsOf = (view: string) => model.views.find((v) => v.view === view)?.fields ?? [];

  const base = new Map((eff.data?.views ?? []).map((v) => [v.view, groupsOnly(v)]));
  const fromGroups = (view: string) => {
    const b = base.get(view);
    return b ? startFromGroups(model.model, b, fieldsOf(view)) : null;
  };


  useEffect(() => {
    if (!eff.data) return;
    setChoices((prev) => {
      const next = { ...prev };
      for (const v of eff.data.views ?? []) {
        const id = k(model.model, v.view);
        if (next[id]) continue;
        const row = mine.find((o) => o.model === model.model && o.view === v.view);
        const start = startFromGroups(model.model, groupsOnly(v), fieldsOf(v.view));
        next[id] = !row
          ? { model: model.model, view: v.view, action: "inherit", draft: start, revision: 0 }
          : {
              model: model.model,
              view: v.view,
              action: row.denied ? "deny" : "set",
              draft: row.denied
                ? start
                : {
                    model: model.model,
                    view: v.view,
                    field_mode: row.field_mode,
                    fields: row.fields ?? [],
                    masked: row.masked ?? [],
                  },
              revision: row.revision,
            };
      }
      return next;
    });


    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eff.data]);

  const shown = (eff.data?.views ?? []).flatMap((v): AccessGroupView[] => {
    const c = choices[k(model.model, v.view)];
    if (!c || c.action === "deny") return [];
    if (c.action === "set") return [c.draft];
    const g = fromGroups(v.view);
    return g && base.get(v.view)?.accessible ? [g] : [];
  });

  const change = (next: AccessGroupView[]) =>
    setChoices((prev) => {
      const out = { ...prev };
      for (const v of model.views) {
        const id = k(model.model, v.view);
        const before = shown.find((x) => x.view === v.view);
        const after = next.find((x) => x.view === v.view);
        if (before === after || !out[id]) continue;

        out[id] = after
          ? { ...out[id], action: "set", draft: after }
          : { ...out[id], action: "deny" };
      }
      return out;
    });

  const pick = (view: string, action: ViewChoice["action"]) =>
    setChoices((prev) => {
      const id = k(model.model, view);
      const c = prev[id];
      if (!c) return prev;
      const draft =
        action === "set" && c.action !== "set" ? (fromGroups(view) ?? c.draft) : c.draft;
      return { ...prev, [id]: { ...c, action, draft } };
    });

  return (
    <div className="rounded-md border p-2" data-adjust-model={model.model}>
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
              hideModels
              value={shown}
              onChange={change}
              viewNote={(_, view) => {
                const c = choices[k(model.model, view)];
                const b = base.get(view);
                if (!c) return null;
                const diff =
                  c.action === "set" && b ? diffVsGroups(c.draft, b, fieldsOf(view)) : null;
                return (
                  <>
                    {diff && (diff.more > 0 || diff.less > 0) && (
                      <span className="text-muted-foreground text-xs" data-adjust-diff={view}>
                        {translate("host:m_0fcf3e66b46a", { v0: diff.more, v1: diff.less })}
                      </span>
                    )}
                    <Select
                      value={c.action}
                      onValueChange={(a) => pick(view, a as ViewChoice["action"])}
                    >
                      <SelectTrigger
                        size="sm"
                        className="h-7 w-44 text-xs"
                        data-adjust-choice={view}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ACTIONS.map((o) => (
                          <SelectItem key={o.action} value={o.action}>
                            {translate(o.key)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                );
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
