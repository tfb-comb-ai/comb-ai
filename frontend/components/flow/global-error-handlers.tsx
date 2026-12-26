"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";












import { useEffect, useState } from "react";
import { Plus, Send, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import type { ErrorHandler } from "@/lib/contracts.gen";
import { type ChangeRef, useTestErrorHandler } from "@/lib/hooks";

type Channel = NonNullable<ErrorHandler["channel"]>;

const CHANNELS: { value: Channel; label: string }[] = [
  {
    value: "feishu",
    get label() {
      return translate("host:m_7e4419d1de25");
    },
  },
  {
    value: "dingtalk",
    get label() {
      return translate("host:m_27389885c97c");
    },
  },
  {
    value: "wecom",
    get label() {
      return translate("host:m_f3943a7b3681");
    },
  },
  {
    value: "custom",
    get label() {
      return translate("host:m_4eafa9e925b3");
    },
  },
  {
    value: "email",
    get label() {
      return translate("host:m_3d708e8e8b1f");
    },
  },
];

interface Props {
  workflowId: string;
  handlers: ErrorHandler[];
  onChange: (next: ErrorHandler[]) => void;
  change?: ChangeRef | null;
}

export function GlobalErrorHandlers({ workflowId, handlers, onChange, change }: Props) {
  const { locale: uiLocale } = useLocale();

  const test = useTestErrorHandler();
  const [testing, setTesting] = useState<number | null>(null);







  const [draft, setDraft] = useState<ErrorHandler[]>(handlers);

  useEffect(() => setDraft(handlers), [handlers]);

  const patch = (index: number, next: Partial<ErrorHandler>) =>
    setDraft(draft.map((h, i) => (i === index ? { ...h, ...next } : h)));

  const commit = () => onChange(draft);

  return (
    <div className="border-b p-2">
      <p className="px-1 pb-1 text-xs font-medium">{translate("host:m_f4e0e5c6d5d3")}</p>
      <p className="text-muted-foreground px-1 pb-2 text-[11px]">
        {" "}
        {translate("host:m_1c1da5c7cdbf")}{" "}
      </p>

      {draft.map((handler, index) => (
        <div key={index} className="mb-1.5 rounded-sm border p-2">
          <div className="flex items-center gap-1.5">
            <Select
              value={handler.channel ?? "feishu"}
              onValueChange={(v) =>
                onChange(draft.map((h, i) => (i === index ? { ...h, channel: v as Channel } : h)))
              }
            >
              <SelectTrigger size="sm" className="h-7 w-24 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNELS.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {localizedRecordField(c, "label", uiLocale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              size="sm"
              className="flex-1 text-xs"
              placeholder={translate("host:m_ec2e19f625da")}
              value={handler.name ?? ""}
              onChange={(e) => patch(index, { name: e.target.value })}
              onBlur={commit}
            />
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={translate("host:m_a49d32136de1")}
              title={translate("host:m_0d420894c57a")}
              disabled={
                testing === index ||
                (handler.channel === "email"
                  ? !(handler.recipients ?? []).length && !handler.notify_publisher
                  : !handler.url)
              }
              onClick={() => {
                setTesting(index);
                test.mutate(
                  { workflowId, handler, change },
                  {
                    onSuccess: () => toast.success(translate("host:m_b9c7573c222a")),
                    onError: (error) =>
                      toast.error(translate("host:m_b5d95f79a156"), {
                        description:
                          error instanceof ApiError
                            ? error.message
                            : translate("host:m_4af4331eb2a6"),
                      }),
                    onSettled: () => setTesting(null),
                  },
                );
              }}
            >
              <Send />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive size-7"
              aria-label={translate("host:m_2f9daa828907")}
              onClick={() => onChange(draft.filter((_, i) => i !== index))}
            >
              <Trash2 />
            </Button>
          </div>
          {handler.channel === "email" ? (
            <>
              <Textarea
                className="mt-1.5 text-xs"
                rows={2}
                placeholder={translate("host:m_6445d713436d")}
                value={(handler.recipients ?? []).join(", ")}
                onChange={(e) =>
                  patch(index, {
                    recipients: e.target.value
                      .split(/[,，]/)
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
                onBlur={commit}
              />
              <label className="mt-1.5 flex items-center gap-2 text-xs">
                <Checkbox
                  checked={handler.notify_publisher ?? false}
                  onCheckedChange={(v) => {
                    const next = draft.map((h, i) =>
                      i === index ? { ...h, notify_publisher: v === true } : h,
                    );
                    setDraft(next);
                    onChange(next);
                  }}
                />{" "}
                {translate("host:m_47d360c77457")}{" "}
              </label>
            </>
          ) : (
            <Input
              size="sm"
              className="figure mt-1.5 text-xs"
              placeholder={translate("host:m_c9151ef113fc")}
              value={handler.url ?? ""}
              onChange={(e) => patch(index, { url: e.target.value })}
              onBlur={commit}
            />
          )}
        </div>
      ))}

      <Button
        variant="outline"
        size="sm"
        className="h-7 w-full text-xs"
        onClick={() => onChange([...draft, { channel: "feishu", name: "", url: "" }])}
      >
        <Plus /> {translate("host:m_7a8a11ead507")}{" "}
      </Button>
      <p className="text-muted-foreground px-1 pt-2 text-[11px]">
        {" "}
        {translate("host:m_6d75e3cfe910")}{" "}
        <span className="figure">{translate("host:m_99cdde58b9b7")}</span>
        {translate("host:m_b3009688317e")} <span className="figure"> SMTP_HOST</span> /
        <span className="figure">SMTP_FROM</span> {translate("host:m_0d23b1fa2bb7")}{" "}
      </p>
    </div>
  );
}
