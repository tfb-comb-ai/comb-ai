"use client";

import { useState } from "react";
import { toast } from "sonner";

import { useNewCode } from "@/lib/new-code";
import { CodeValue } from "@/components/code-value";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type {
  CodeApplyItem,
  CodeReferences,
  CodeResourceRef,
  DatasetAsset,
} from "@/lib/contracts.gen";
import {
  baseOf,
  type CodeResourceKind,
  deleteResource,
  fetchResource,
  saveResource,
  useCodeChange,
} from "@/lib/code-change";
import { applyChange } from "@/lib/apply-host";
import { ApplyCancelled } from "@/lib/apply-flow";
import { codeApi } from "@/lib/code-repo";
import { confirmDialog } from "@/lib/confirm";
import {
  collectDependents,
  deleteDependentsText,
  deletionRank,
  describeRefs,
  REPORT_KINDS,
  refKey,
} from "@/lib/delete-dependents";
import { stashSaveMode, type StashKind } from "@/lib/code-apply";
import { putStash } from "@/lib/code-stash";
import { modelApplyText } from "@/lib/model-apply-text";
import { CODE_KIND, minimalDefinition, type CodeFactoryKind } from "@/lib/code-platform";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.platform.factory.${key}`, params);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type CodeTarget = { id: string; name: string; kind: CodeFactoryKind };





export function useCodeResourceOps() {
  const { spaceId, current, ensure, refresh, apply } = useCodeChange();

  const direct = (kind: StashKind, code: string) => stashSaveMode(apply, kind, code) === "stash";


  async function open(name: string) {
    const title = current?.title ?? translate("common:codeRepo.change.autoTitle", { name });
    return { id: await ensure(title), title };
  }


  async function downstreamOf(
    changeId: string | null,
    ref: { kind: string; code: string },
  ): Promise<CodeResourceRef[]> {
    const base = changeId ? `/changes/${changeId}/resources` : "/resources";
    const path = `${base}/${ref.kind}/${encodeURIComponent(ref.code)}/references`;
    try {
      return (await api.get<CodeReferences>(codeApi(spaceId, path))).downstream ?? [];
    } catch {
      return [];
    }
  }

  const confirmDependents = (refs: CodeResourceRef[]) =>
    confirmDialog({
      title: deleteDependentsText.title(refs.length),
      description: deleteDependentsText.description(describeRefs(refs)),
      confirmLabel: deleteDependentsText.confirm(),
      destructive: true,
    });

  return {
    spaceId,

    async create(kind: "collection" | "model", code: string, name: string) {
      const target = CODE_KIND[kind] as StashKind;
      if (direct(target, code)) {
        await putStash(spaceId, target, code, {
          definition: minimalDefinition(kind, code, name, spaceId),
          base: {},
          expected_revision: null,
        });
        toast.success(modelApplyText.createdInStash());
        return;
      }
      const change = await open(name);
      await saveResource(spaceId, change.id, CODE_KIND[kind], code, {
        definition: minimalDefinition(kind, code, name, spaceId),
        base: {},
      });
      await refresh();
      toast.success(translate("common:codeRepo.change.saved", { title: change.title }));
    },


    async rename(target: CodeTarget, name: string) {
      const kind = CODE_KIND[target.kind];
      if (direct(kind as StashKind, target.id)) {
        await applyChange({
          spaceId,
          kind,
          code: target.id,
          name,
          review: apply.review,
          edit: (definition) => ({ ...definition, name }),
          legacy:
            target.kind === "table"
              ? async () =>
                  (await api.get<DatasetAsset>(`/dataset-assets/${encodeURIComponent(target.id)}`))
                    .dataset as unknown as Record<string, unknown>
              : undefined,
        });
        await refresh();
        return;
      }
      const change = await open(target.name);
      const document = await fetchResource(spaceId, change.id, kind, target.id);

      const legacy =
        !document && target.kind === "table"
          ? (await api.get<DatasetAsset>(`/dataset-assets/${encodeURIComponent(target.id)}`))
              .dataset
          : null;
      if (!document && !legacy) throw new Error(t("notFound", { name: target.name }));
      await saveResource(spaceId, change.id, kind, target.id, {
        definition: { ...(document?.definition ?? legacy), name },
        base: baseOf(document),
      });
      await refresh();
      toast.success(translate("common:codeRepo.change.saved", { title: change.title }));
    },








    async remove(targets: CodeTarget[]): Promise<string[]> {
      const refOf = (target: CodeTarget) => ({ kind: CODE_KIND[target.kind], code: target.id });
      const ordered = [...targets].sort(
        (a, b) => deletionRank(CODE_KIND[a.kind]) - deletionRank(CODE_KIND[b.kind]),
      );
      if (targets.every((t) => direct(CODE_KIND[t.kind] as StashKind, t.id))) {
        const failures: string[] = [];
        const own = new Set(targets.map((target) => refKey(refOf(target))));
        const taken = new Set<string>();
        const plans: { target: CodeTarget; reports: CodeResourceRef[] }[] = [];
        for (const target of ordered) {
          const refs = (await downstreamOf(null, refOf(target))).filter(
            (ref) => !own.has(refKey(ref)),
          );
          const blocking = refs.filter(
            (ref) => target.kind !== "model" || !REPORT_KINDS.has(ref.kind),
          );
          if (blocking.length) {
            failures.push(
              deleteDependentsText.blocked(
                target.name,
                describeRefs(collectDependents([], [blocking])),
              ),
            );
            continue;
          }
          const reports = refs.filter((ref) => !taken.has(refKey(ref)));
          reports.forEach((ref) => taken.add(refKey(ref)));
          plans.push({ target, reports });
        }
        const cascade = collectDependents(
          [],
          plans.map((plan) => plan.reports),
        );
        if (cascade.length && !(await confirmDependents(cascade))) throw new ApplyCancelled();
        for (const { target, reports } of plans) {
          try {
            if (
              target.kind === "table" &&
              !(await fetchResource(spaceId, null, "table", target.id))
            ) {

              await api.delete(`/datasets/${encodeURIComponent(target.id)}`);
              continue;
            }
            const withReports: CodeApplyItem[] = [];
            for (const ref of reports) {
              const document = await fetchResource(
                spaceId,
                null,
                ref.kind as CodeResourceKind,
                ref.code,
              );
              if (document)
                withReports.push({
                  kind: ref.kind as CodeApplyItem["kind"],
                  code: ref.code,
                  op: "delete",
                  base: baseOf(document),
                });
            }
            await applyChange({
              spaceId,
              kind: CODE_KIND[target.kind],
              code: target.id,
              name: target.name,
              review: apply.review,
              withReports,
            });
          } catch (error) {
            failures.push(`${target.name} (${message(error)})`);
          }
        }
        await refresh();
        return failures;
      }
      const change = await open(targets[0].name);
      const dependents = collectDependents(
        targets.map(refOf),
        await Promise.all(targets.map((target) => downstreamOf(change.id, refOf(target)))),
      );
      if (dependents.length && !(await confirmDependents(dependents))) throw new ApplyCancelled();
      const failures: string[] = [];

      for (const ref of dependents) {
        const kind = ref.kind as CodeResourceKind;
        try {
          const document = await fetchResource(spaceId, change.id, kind, ref.code);
          if (document) await deleteResource(spaceId, change.id, kind, ref.code, baseOf(document));
        } catch (error) {
          failures.push(`${ref.name || ref.code} (${message(error)})`);
        }
      }
      if (failures.length) {
        await refresh();
        return failures;
      }
      for (const target of ordered) {
        try {
          const kind = CODE_KIND[target.kind];
          const document = await fetchResource(spaceId, change.id, kind, target.id);
          if (!document && target.kind === "table") {

            await api.delete(`/datasets/${encodeURIComponent(target.id)}`);
            continue;
          }
          if (!document) throw new Error(t("notFound", { name: target.name }));
          await deleteResource(spaceId, change.id, kind, target.id, baseOf(document));
        } catch (error) {
          failures.push(`${target.name} (${message(error)})`);
        }
      }
      await refresh();
      const done = targets.length - failures.length + dependents.length;
      if (done) toast.success(t("deleted", { count: done, title: change.title }));
      return failures;
    },
  };
}


export function CreateCodeResourceDialog({
  kind,
  label,
  onClose,
  onCreated,
}: {

  kind: "collection" | "model";
  label: string;
  onClose: () => void;
  onCreated: (code: string) => void;
}) {
  useLocale();
  const ops = useCodeResourceOps();
  const newCode = useNewCode(kind === "collection" ? "dataset" : "model");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const made = await newCode.create(name, ops.spaceId, async (code) => {
        await ops.create(kind, code, name.trim());
        return code;
      });
      onCreated(made);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate("host:m_ea82714f2930", { v0: label })}</DialogTitle>
          <DialogDescription>{t("createHint")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field>
            <FieldLabel htmlFor="factory-create-name">
              {translate("host:m_d44e9b3d3b31")}
            </FieldLabel>
            <Input
              id="factory-create-name"
              value={name}
              maxLength={200}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel>{t("codeLabel")}</FieldLabel>
            <CodeValue code="" />
            <FieldDescription>{translate("host:m_46ad45dd9bd9")}</FieldDescription>
          </Field>
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? translate("host:m_d3d21191f32e") : translate("host:m_fac2a67ad878")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


export function DeleteCodeDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: CodeTarget;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  useLocale();
  const ops = useCodeResourceOps();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const failures = await ops.remove([target]);
      if (failures.length) {
        setError(failures.join("; "));
        return;
      }
      await onDeleted();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("deleteTitle", { name: target.name })}</DialogTitle>
          <DialogDescription>{t("deleteBody")}</DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void submit()}>
            {busy ? translate("host:m_4fd4f40094d4") : translate("host:m_2f9daa828907")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
