"use client";

import { FileText } from "lucide-react";
import { Download, Plus, Trash2 } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";

import { LastEvalHint } from "@/components/assistant-settings/last-eval-hint";
import { SkillDialog } from "@/components/assistant-settings/skill-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useLocale } from "@/i18n/provider";
import type { SkillSummary } from "@/lib/assistant.gen";
import {
  fetchSkillExport,
  useDeleteSkill,
  useEnableSkill,
  useSkills,
  type SkillScope,
} from "@/lib/assistant/config-hooks";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";
import { saveToDownloadCenter } from "@/lib/download-center";


export function SkillsTab({ scope }: { scope: SkillScope }) {
  const { locale: uiLocale } = useLocale();
  const skills = useSkills(scope);
  const enable = useEnableSkill();
  const remove = useDeleteSkill();

  const [dialog, setDialog] = useState<string | null>(null);

  const exportSkill = async (skill: SkillSummary) => {
    try {
      await saveToDownloadCenter(
        await fetchSkillExport(skill.id),
        `${skill.name}.md`,
        "text/markdown;charset=utf-8",
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const deleteSkill = async (skill: SkillSummary) => {
    const ok = await confirmDialog({
      title: t.deleteSkillTitle(),
      description: t.deleteSkillBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) remove.mutate(skill.id, { onError: (e) => toast.error(e.message) });
  };

  return (
    <div className="max-w-3xl space-y-3">
      {scope === "tenant" ? <LastEvalHint /> : null}
      <div className="flex items-start justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          {scope === "tenant" ? t.tenantSkillsHint() : t.skillsHint()}
        </p>
        <Button type="button" size="sm" onClick={() => setDialog("new")}>
          <Plus /> {t.importSkill()}
        </Button>
      </div>
      {skills.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {skills.data && skills.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.noSkills()}</p>
      ) : null}
      <ul className="divide-y rounded-md border" data-slot="skill-list">
        {skills.data?.map((skill) => (
          <li key={skill.id} className="flex items-start gap-3 p-3" data-skill={skill.name}>
            <Switch
              aria-label={t.enableSkill(skill.name)}
              checked={skill.enabled}
              disabled={enable.isPending}
              onCheckedChange={(enabled) =>
                enable.mutate({ id: skill.id, enabled }, { onError: (e) => toast.error(e.message) })
              }
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {skill.name}{" "}
                {skill.kind === "template" ? (
                  <span className="text-muted-foreground mr-1 rounded border px-1 text-xs font-normal">
                    {t.kindTemplate()}
                  </span>
                ) : null}
                <span className="text-muted-foreground text-xs font-normal">
                  {t.versionN(skill.version)}
                </span>
              </p>
              <p className="text-muted-foreground line-clamp-2 text-xs">{skill.description}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${t.viewFullText()}：${skill.name}`}
              title={t.viewFullText()}
              onClick={() => setDialog(skill.id)}
            >
              <FileText className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${t.export()}：${skill.name}`}
              title={t.export()}
              onClick={() => void exportSkill(skill)}
            >
              <Download className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${t.delete()}：${skill.name}`}
              title={t.delete()}
              onClick={() => void deleteSkill(skill)}
            >
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      {dialog ? (
        <SkillDialog
          key={dialog}
          scope={scope}
          skillId={dialog === "new" ? null : dialog}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
