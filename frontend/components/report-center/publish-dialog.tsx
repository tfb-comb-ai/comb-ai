"use client";







import { Check, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { useSpace } from "@/components/space-provider";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { buildTree, useMaintainTree, type TreeNode } from "@/lib/portal";
import { rememberPublish } from "@/lib/portal-publish";
import { secretWhere } from "@/lib/assistant/share";
import { newCodes } from "@/lib/new-code";
import { pt } from "@/lib/portal-text";





const codeKey = (artifactId: string) => `shuzi.publishCode.v1:${artifactId}`;

async function publishCode(artifactId: string, title: string, spaceId: string): Promise<string> {
  const held = localStorage.getItem(codeKey(artifactId));
  if (held) return held;
  const [code] = await newCodes("dataapp", [title], spaceId);
  localStorage.setItem(codeKey(artifactId), code!);
  return code!;
}

function sectionsOf(nodes: TreeNode[], prefix: string[] = []): { id: string; label: string }[] {
  return nodes
    .filter((n) => n.kind === "section")
    .flatMap((n) => [
      { id: n.id, label: [...prefix, n.title].join(" / ") },
      ...sectionsOf(n.children, [...prefix, n.title]),
    ]);
}

export function PublishToCenterDialog({
  artifactId,
  title: initialTitle,
  version,
  spaceId,
  secretWarning,
  sendText,
  onClose,
}: {
  artifactId: string;
  title: string;
  version?: number;

  spaceId: string | null | undefined;

  secretWarning?: string | null;
  sendText?: (text: string) => boolean;
  onClose: () => void;
}) {
  const { spaces } = useSpace();
  const space = spaces.find((s) => s.id === spaceId);
  const canMaintain = !!space && !space.archived && space.permissions.includes("portal.edit");
  const tree = useMaintainTree(canMaintain ? space!.id : undefined);
  const sections = useMemo(() => sectionsOf(buildTree(tree.data?.nodes ?? [])), [tree.data?.nodes]);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(initialTitle);
  const [section, setSection] = useState<string>("");
  const ready = !busy && !!space && !!title.trim() && (!canMaintain || !!section) && !!sendText;
  const publish = async () => {
    if (!space || !sendText) return;
    setBusy(true);
    let code: string;
    try {
      code = await publishCode(artifactId, title.trim(), space.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      return;
    } finally {
      setBusy(false);
    }
    if (canMaintain && section)
      rememberPublish({ spaceId: space.id, code, sectionId: section, title: title.trim() });
    if (!sendText(pt.publishAsk(code, title.trim()))) {
      toast.error(pt.stillGenerating());
      return;
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-portal-publish="">
        <DialogHeader>
          <DialogTitle>{pt.publishTitle()}</DialogTitle>
          <DialogDescription>{pt.publishHint()}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-col gap-1.5">
            <Label>{pt.whichVersion()}</Label>
            <p className="rounded-md border px-3 py-2">{pt.latestVersion(version ?? 1)}</p>
          </div>
          <ul className="flex flex-col gap-1.5">
            {[pt.checkHardcoded(), pt.checkApprove(), pt.checkSurvives()].map((line) => (
              <li key={line} className="flex items-start gap-2">
                <Check className="text-primary mt-0.5 size-4 shrink-0" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
          {secretWarning ? (
            <Alert
              className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              data-slot="portal-publish-secret-warning"
            >
              <TriangleAlert />
              <AlertDescription className="text-current">
                <p className="font-medium">{pt.secretWarning()}</p>
                <p className="text-xs">{pt.secretWarningWhere(secretWhere(secretWarning))}</p>
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="portal-publish-title">{pt.displayName()}</Label>
            <Input
              id="portal-publish-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          {!space ? (
            <p className="text-muted-foreground">{pt.publishNoSpace()}</p>
          ) : canMaintain ? (
            <div className="flex flex-col gap-1.5">
              <Label>{pt.section()}</Label>
              <Select value={section} onValueChange={setSection}>
                <SelectTrigger aria-label={pt.section()}>
                  <SelectValue placeholder={sections.length ? pt.pickSection() : pt.noSections()} />
                </SelectTrigger>
                <SelectContent>
                  {sections.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">{pt.inheritsAudience()}</p>
            </div>
          ) : (
            <p className="bg-muted/50 rounded-md p-3 text-xs">{pt.askMaintainer()}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {pt.cancel()}
          </Button>
          <Button
            disabled={!ready}
            onClick={() => void publish()}
            data-slot="portal-publish-confirm"
          >
            {pt.publish()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
