"use client";

import { UserRef } from "@/components/user-ref";
import { Save } from "lucide-react";
import { RotateCcw, Upload } from "@/components/icons/animated";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { DiffView } from "@/components/assistant-settings/prompt-editor";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import {
  useCreateSkill,
  useRollbackSkill,
  useSkill,
  useSkillVersion,
  useSkillVersions,
  useUpdateSkill,
  type SkillKind,
  type SkillScope,
} from "@/lib/assistant/config-hooks";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";

const TEMPLATE = (description: string, body: string) =>
  `---\nname: my-skill\ndescription: ${description}\n---\n${body}\n`;


function VersionText({ id, version }: { id: string; version: number }) {
  const [open, setOpen] = useState(false);
  const detail = useSkillVersion(id, open ? version : null);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="text-primary text-xs underline">
        {t.viewText()}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="bg-muted/40 mt-1 max-h-40 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">
          {detail.data?.markdown ?? ""}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}





export function SkillDialog({
  scope,
  skillId,
  onClose,
}: {
  scope: SkillScope;
  skillId: string | null;
  onClose: () => void;
}) {
  const { locale: uiLocale } = useLocale();
  const detail = useSkill(skillId);
  const versions = useSkillVersions(skillId);
  const create = useCreateSkill();
  const update = useUpdateSkill();
  const rollback = useRollbackSkill();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [newKind, setNewKind] = useState<SkillKind>("skill");
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const importing = skillId === null;
  const kind = importing ? newKind : (detail.data?.kind ?? "skill");

  useEffect(() => {
    if (detail.data) setText(detail.data.markdown);
  }, [detail.data]);

  const fail = (e: Error) => setError(e.message);
  const submit = () => {
    setError(null);
    if (importing)
      create.mutate(
        { scope, markdown: text, note: note.trim(), kind: newKind },
        {
          onSuccess: () => {
            toast.success(t.imported());
            onClose();
          },
          onError: fail,
        },
      );
    else
      update.mutate(
        { id: skillId, markdown: text, note: note.trim() },
        {
          onSuccess: (saved) => {
            toast.success(t.savedAsVersion(saved.version));
            setNote("");
          },
          onError: fail,
        },
      );
  };
  const doRollback = async (version: number) => {
    if (!skillId) return;
    const ok = await confirmDialog({
      title: t.rollbackConfirmTitle(version),
      description: t.rollbackConfirmBody(),
      confirmLabel: t.rollbackAction(),
    });
    if (!ok) return;
    setError(null);
    rollback.mutate(
      { id: skillId, version, note: t.rolledBackTo(version) },
      { onSuccess: () => toast.success(t.rolledBackTo(version)), onError: fail },
    );
  };

  const busy = create.isPending || update.isPending;
  const changed = importing ? text.trim() !== "" : text !== (detail.data?.markdown ?? "");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {importing ? (kind === "template" ? t.newTemplate() : t.importSkill()) : t.editSkill()}
          </DialogTitle>
          <DialogDescription>{importing ? t.importSkillHint() : t.skillsHint()}</DialogDescription>
        </DialogHeader>
        {importing ? (
          <RadioGroup
            aria-label={t.skillKind()}
            value={newKind}
            onValueChange={(value) => setNewKind(value as SkillKind)}
            className="gap-1"
            data-slot="skill-kind"
          >
            <Label className="flex items-center gap-2 text-sm font-normal">
              <RadioGroupItem value="skill" />
              {t.skillKindSkillHint()}
            </Label>
            <Label className="flex items-center gap-2 text-sm font-normal">
              <RadioGroupItem value="template" />
              {t.skillKindTemplateHint()}
            </Label>
          </RadioGroup>
        ) : null}
        {kind === "template" ? (
          <p className="text-muted-foreground text-xs" data-slot="template-args-hint">
            {t.templateArgsHint()}
          </p>
        ) : null}
        {error ? (
          <Alert variant="destructive" role="alert" data-slot="skill-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <Textarea
          aria-label="SKILL.md"
          rows={14}
          className="font-mono text-xs"
          placeholder={TEMPLATE(t.skillDescriptionExample(), t.skillBodyExample())}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {importing ? (
          <div>
            <input
              ref={file}
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              className="hidden"
              data-slot="skill-file"
              onChange={async (event) => {
                const chosen = event.target.files?.[0];
                if (chosen) setText(await chosen.text());
                event.target.value = "";
              }}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}>
              <Upload /> {t.chooseFile()}
            </Button>
          </div>
        ) : detail.data ? (
          <DiffView before={detail.data.markdown} after={text} />
        ) : null}
        <Input
          aria-label={t.changeNote()}
          placeholder={t.changeNotePlaceholder()}
          maxLength={200}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <div>
          <Button type="button" disabled={!changed || busy} onClick={submit}>
            <Save /> {importing ? t.importAction() : t.saveAsNewVersion()}
          </Button>
        </div>
        {!importing && versions.data ? (
          <section aria-label={t.versionHistory()}>
            <h3 className="mb-1 text-sm font-medium">{t.versionHistory()}</h3>
            <ul className="divide-y" data-slot="skill-versions">
              {versions.data.map((v, index) => (
                <li key={v.version} className="space-y-1 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{t.versionN(v.version)}</span>
                    {index === 0 ? (
                      <span className="text-muted-foreground text-xs">{t.currentLabel()}</span>
                    ) : null}
                    <span className="text-muted-foreground text-xs">
                      <UserRef id={v.created_by} /> ·{" "}
                      {new Date(v.created_at).toLocaleString(uiLocale)}
                    </span>
                    <div className="flex-1" />
                    {index > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={rollback.isPending}
                        onClick={() => void doRollback(v.version)}
                      >
                        <RotateCcw /> {t.rollbackToThis()}
                      </Button>
                    ) : null}
                  </div>
                  {v.note ? <p className="text-muted-foreground text-xs">{v.note}</p> : null}
                  {skillId ? <VersionText id={skillId} version={v.version} /> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
